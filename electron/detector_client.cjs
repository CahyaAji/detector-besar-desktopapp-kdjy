// DRONE DETECTOR TCP CLIENT (Node.js, Electron MAIN process)
//
// Connects to the drone detector TCP server, re-assembles binary frames from the
// byte stream, decodes Heartbeat (type 1) and Drone Target (type 56) messages and
// emits them as events.
//
// This is a .cjs file because package.json has "type": "module".
//
// Usage (from electron/main.js):
//   import detector from './detector_client.cjs';
//   const { DetectorClient } = detector;
//
//   const client = new DetectorClient({ host: "192.168.1.10", port: 5555 });
//   client.on("state", (s) => console.log("state:", s));
//   client.on("heartbeat", (hb, meta) => console.log("HB", hb));
//   client.on("drone", (drone, meta) => console.log("DRONE", drone));
//   client.on("error", (err) => console.error(err.message));
//   client.start();
//   // ...later
//   client.stop();
//
// Events:
//   "state"        (state)           - "stopped" | "connecting" | "connected" | "reconnecting"
//   "connect"      ()                - socket connected
//   "disconnect"   ({ hadError })    - an established connection was lost
//   "reconnecting" ({ delayMs, attempt }) - a reconnect was scheduled
//   "heartbeat"    (data, meta)      - decoded heartbeat (type 1)
//   "drone"        (data, meta)      - decoded drone target (type 56)
//   "unknown"      ({ hex }, meta)   - well-formed frame with an unrecognised type
//   "malformed"    ({ reason, type }, meta) - well-formed frame whose payload is too short
//   "frame"        (frame, meta)     - every complete raw frame (Buffer)
//   "error"        (err)             - socket / framing / decoding problem
//
// meta = { timestamp (ISO, receive time), dataType, frameLength, declaredLength, checksum }

"use strict";

const net = require("node:net");
const { EventEmitter } = require("node:events");

// ============ CONSTANTS ============
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 5555;
const DEFAULT_RECONNECT_DELAY_MS = 1000; // first retry delay (grows exponentially)
const DEFAULT_RECONNECT_MAX_DELAY_MS = 15000;
const DEFAULT_KEEPALIVE_MS = 5000;
// No bytes from the device (or no connection established) for this long => drop & reconnect.
// Detects half-open links (cable pulled, device powered off) that TCP itself would not notice for minutes.
const DEFAULT_IDLE_TIMEOUT_MS = 30000;

const START_FLAG = Buffer.from([0xee, 0xee, 0xee, 0xee]);
const END_FLAG = Buffer.from([0xaa, 0xaa, 0xaa, 0xaa]);
const HEADER_LEN = 29;
const TRAILER_LEN = 5; // 1 checksum byte + 4 end flag bytes
const MIN_FRAME_LEN = HEADER_LEN + TRAILER_LEN;
const MAX_FRAME_LEN = 65536;

const TYPE_HEARTBEAT = 1;
const TYPE_DRONE_TARGET = 56;

const STATE = Object.freeze({
    STOPPED: "stopped",
    CONNECTING: "connecting",
    CONNECTED: "connected",
    RECONNECTING: "reconnecting",
});
// ===================================

// --- Helper readers ---
function readCString(buf, offset, maxLen) {
    const slice = buf.subarray(offset, Math.min(offset + maxLen, buf.length));
    const nullIdx = slice.indexOf(0x00);
    return slice.subarray(0, nullIdx === -1 ? slice.length : nullIdx).toString("utf8").trim();
}

/** Round to `decimals`; non-finite numbers (NaN/Infinity from bad floats) become null. */
function roundNum(val, decimals = 6) {
    return Number.isFinite(val) ? Number(val.toFixed(decimals)) : null;
}

// --- Payload parsers (return null when the payload is too short) ---
const HEARTBEAT_MIN_LEN = 50; // up to and including connectionStatus

function parseHeartbeat(data) {
    if (data.length < HEARTBEAT_MIN_LEN) return null;

    return {
        deviceId: data.readInt32LE(0),
        deviceName: readCString(data, 4, 20),
        lng: roundNum(data.readFloatLE(24), 6),
        lat: roundNum(data.readFloatLE(28), 6),
        alt: data.readInt32LE(32),
        opStatus: data.readUInt16LE(36),
        azimuth: roundNum(data.readFloatLE(38), 2),
        deviceType: readCString(data, 42, 4),
        compassStatus: data[46],
        gpsStatus: data[47],
        rfSwitchStatus: data[48],
        connectionStatus: data[49],
        // Optional trailing fields (older firmware may omit them)
        coverageArea: data.length >= 54 ? data.readInt32LE(50) : null,
        recvDeviceId: data.length >= 58 ? data.readInt32LE(54) : null,
        temperature: data.length >= 62 ? roundNum(data.readFloatLE(58), 2) : null,
        humidity: data.length >= 66 ? roundNum(data.readFloatLE(62), 2) : null,
    };
}

const DRONE_FIXED_AFTER_NAME = 69; // bytes following the variable-length name
const DRONE_NAME_OFFSET = 24;

function parseDroneTarget(data) {
    if (data.length < DRONE_NAME_OFFSET) return null;

    const uid = readCString(data, 0, 16);
    const targetId = data.readInt32LE(16);
    const nameLen = data.readUInt32LE(20);

    const nameEnd = DRONE_NAME_OFFSET + nameLen;
    if (nameLen > data.length || data.length < nameEnd + DRONE_FIXED_AFTER_NAME) return null;

    const name = data.subarray(DRONE_NAME_OFFSET, nameEnd).toString("utf8");
    const off = nameEnd;

    return {
        uid,
        targetId,
        name,
        lat: roundNum(data.readFloatLE(off + 4), 6),
        lng: roundNum(data.readFloatLE(off), 6),
        alt: data.readInt32LE(off + 8), // ketinggian MSL (diatas permukaan laut)
        height: data.readInt32LE(off + 12), // ketinggian relatif terhadap permukaan tanah
        heading: data.readInt32LE(off + 16), // sudut lokasi drone dari detector (0 is north)
        distance: data.readInt32LE(off + 20),
        speed: roundNum(data.readDoubleLE(off + 61), 2),
        pilotLat: roundNum(data.readFloatLE(off + 28), 6),
        pilotLng: roundNum(data.readFloatLE(off + 24), 6),
        frequency: data.readDoubleLE(off + 32),
        bandwidth: data.readDoubleLE(off + 40),
        signalStrength: roundNum(data.readDoubleLE(off + 48), 2),
        confidence: data[off + 56],
        timestamp: data.readUInt32LE(off + 57),
    };
}

/**
 * Decode a complete raw frame into { type, data, meta }.
 * `type` is "heartbeat" | "drone" | "unknown" | "malformed".
 */
function decodeFrame(frame) {
    const dataType = frame.readUInt16LE(19);
    const dataSection = frame.subarray(HEADER_LEN, frame.length - TRAILER_LEN);

    const meta = {
        timestamp: new Date().toISOString(),
        dataType,
        frameLength: frame.length,
        declaredLength: frame.readUInt32LE(6),
        checksum: frame[frame.length - TRAILER_LEN],
    };

    if (dataType === TYPE_HEARTBEAT) {
        const data = parseHeartbeat(dataSection);
        return data
            ? { type: "heartbeat", data, meta }
            : { type: "malformed", data: { reason: "Heartbeat payload too short", type: "heartbeat" }, meta };
    }
    if (dataType === TYPE_DRONE_TARGET) {
        const data = parseDroneTarget(dataSection);
        return data
            ? { type: "drone", data, meta }
            : { type: "malformed", data: { reason: "Drone target payload too short", type: "drone" }, meta };
    }
    return { type: "unknown", data: { hex: dataSection.toString("hex") }, meta };
}

// --- Stream framer (handles split & merged TCP chunks, resyncs after garbage) ---
const NEED_MORE = -1;
const BAD_FRAME = -2;

/** Returns the exclusive end index of the frame at buf[0], NEED_MORE or BAD_FRAME. */
function findFrameEnd(buf) {
    // Preferred: trust the declared total length (bytes 6-9) if it is sane.
    const declared = buf.readUInt32LE(6);
    if (declared >= MIN_FRAME_LEN && declared <= MAX_FRAME_LEN) {
        if (buf.length < declared) return NEED_MORE; // don't guess while the frame is still arriving
        if (buf.subarray(declared - END_FLAG.length, declared).equals(END_FLAG)) return declared;
    }

    // Fallback: scan for the end flag (declared length missing / inconsistent).
    const pos = buf.indexOf(END_FLAG, MIN_FRAME_LEN - END_FLAG.length);
    if (pos !== -1 && pos + END_FLAG.length <= MAX_FRAME_LEN) return pos + END_FLAG.length;

    return buf.length >= MAX_FRAME_LEN ? BAD_FRAME : NEED_MORE;
}

/**
 * @param {(frame: Buffer) => void} onFrame called for each complete frame
 * @param {(err: Error) => void} [onError] called if onFrame throws or data had to be discarded
 * @returns {(chunk: Buffer) => void}
 */
function createFrameExtractor(onFrame, onError) {
    let buffer = Buffer.alloc(0);

    return function pushChunk(chunk) {
        buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;

        while (buffer.length >= MIN_FRAME_LEN) {
            const startIdx = buffer.indexOf(START_FLAG);

            if (startIdx === -1) {
                // Keep a possible partial start flag at the tail.
                buffer = buffer.subarray(buffer.length - (START_FLAG.length - 1));
                return;
            }
            if (startIdx > 0) buffer = buffer.subarray(startIdx); // drop leading garbage
            if (buffer.length < MIN_FRAME_LEN) return;

            const end = findFrameEnd(buffer);
            if (end === NEED_MORE) return;
            if (end === BAD_FRAME) {
                if (onError) onError(new Error("Discarded invalid data: frame exceeded max length without end flag"));
                buffer = buffer.subarray(START_FLAG.length); // resync on the next start flag
                continue;
            }

            const frame = buffer.subarray(0, end);
            buffer = buffer.subarray(end);

            try {
                onFrame(frame);
            } catch (err) {
                if (onError) onError(err);
            }
        }
    };
}

// --- TCP client with exponential-backoff reconnect and idle watchdog ---
class DetectorClient extends EventEmitter {
    /**
     * @param {object} [options]
     * @param {string} [options.host="127.0.0.1"]
     * @param {number} [options.port=5555]
     * @param {boolean} [options.autoReconnect=true]
     * @param {number} [options.reconnectDelayMs=1000]     first retry delay; doubles each failure
     * @param {number} [options.reconnectMaxDelayMs=15000] backoff ceiling
     * @param {number} [options.keepAliveMs=5000]          TCP keep-alive initial delay
     * @param {number} [options.idleTimeoutMs=30000]       drop the link after this long without data (0 = off)
     */
    constructor(options = {}) {
        super();
        this.host = options.host || DEFAULT_HOST;
        this.port = Number(options.port) || DEFAULT_PORT;
        this.autoReconnect = options.autoReconnect !== false;
        this.reconnectDelayMs = options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS;
        this.reconnectMaxDelayMs = options.reconnectMaxDelayMs ?? DEFAULT_RECONNECT_MAX_DELAY_MS;
        this.keepAliveMs = options.keepAliveMs ?? DEFAULT_KEEPALIVE_MS;
        this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;

        this._socket = null;
        this._reconnectTimer = null;
        this._running = false;
        this._state = STATE.STOPPED;
        this._attempt = 0;
        this._stats = this._freshStats();
    }

    get state() {
        return this._state;
    }

    get connected() {
        return this._state === STATE.CONNECTED;
    }

    /** Snapshot of counters, handy for diagnostics / UI. */
    get stats() {
        return { ...this._stats };
    }

    /** Start connecting (and reconnecting, if enabled). Safe to call repeatedly. */
    start() {
        if (this._running) return this;
        this._running = true;
        this._attempt = 0;
        this._connect();
        return this;
    }

    /** Stop the client and close the socket. No further reconnects. */
    stop() {
        if (!this._running) return this;
        this._running = false;

        if (this._reconnectTimer) {
            clearTimeout(this._reconnectTimer);
            this._reconnectTimer = null;
        }

        const socket = this._socket;
        const wasConnected = this._state === STATE.CONNECTED;
        this._socket = null; // marks the socket as stale: its late events are ignored
        if (socket) socket.destroy();

        if (wasConnected) this.emit("disconnect", { hadError: false });
        this._setState(STATE.STOPPED);
        return this;
    }

    // ---------- internals ----------
    _freshStats() {
        return {
            bytesReceived: 0,
            framesReceived: 0,
            framesFailed: 0,
            connectedAt: null,
            lastDataAt: null,
        };
    }

    _setState(state) {
        if (this._state === state) return;
        this._state = state;
        this.emit("state", state);
    }

    _emitError(err) {
        // An "error" event without listeners would throw and crash the main process.
        if (this.listenerCount("error") > 0) this.emit("error", err);
    }

    _handleFrame(frame) {
        const { type, data, meta } = decodeFrame(frame);
        this._stats.framesReceived++;
        this.emit("frame", frame, meta);
        this.emit(type, data, meta);
    }

    _connect() {
        if (!this._running || this._socket) return;

        this._setState(STATE.CONNECTING);

        const socket = new net.Socket();
        this._socket = socket;
        const isCurrent = () => this._socket === socket;

        const pushChunk = createFrameExtractor(
            (frame) => this._handleFrame(frame),
            (err) => {
                this._stats.framesFailed++;
                this._emitError(err);
            }
        );

        socket.setNoDelay(true);
        socket.setKeepAlive(true, this.keepAliveMs);
        // Node's socket timeout is an *inactivity* timer: it also bounds the connect phase
        // and is re-armed by every received chunk.
        if (this.idleTimeoutMs > 0) socket.setTimeout(this.idleTimeoutMs);

        socket.on("connect", () => {
            if (!isCurrent()) return;
            this._attempt = 0;
            this._stats.connectedAt = new Date().toISOString();
            this._setState(STATE.CONNECTED);
            this.emit("connect");
        });

        socket.on("data", (chunk) => {
            if (!isCurrent()) return;
            this._stats.bytesReceived += chunk.length;
            this._stats.lastDataAt = new Date().toISOString();
            pushChunk(chunk);
        });

        socket.on("timeout", () => {
            if (!isCurrent()) return;
            this._emitError(
                new Error(
                    socket.connecting
                        ? `Connection to ${this.host}:${this.port} timed out`
                        : `No data from detector for ${this.idleTimeoutMs} ms`
                )
            );
            socket.destroy(); // triggers "close" -> reconnect
        });

        socket.on("error", (err) => {
            if (isCurrent()) this._emitError(err); // "close" always follows
        });

        socket.on("close", (hadError) => {
            if (!isCurrent()) return;
            this._socket = null;

            if (this._state === STATE.CONNECTED) this.emit("disconnect", { hadError });
            this._scheduleReconnect();
        });

        socket.connect({ port: this.port, host: this.host });
    }

    _scheduleReconnect() {
        if (!this._running || !this.autoReconnect) {
            this._setState(STATE.STOPPED);
            return;
        }
        if (this._reconnectTimer) return;

        // Exponential backoff with ±20% jitter.
        const base = Math.min(this.reconnectMaxDelayMs, this.reconnectDelayMs * 2 ** this._attempt);
        const delayMs = Math.round(base * (0.8 + Math.random() * 0.4));
        this._attempt++;

        this._setState(STATE.RECONNECTING);
        this.emit("reconnecting", { delayMs, attempt: this._attempt });

        this._reconnectTimer = setTimeout(() => {
            this._reconnectTimer = null;
            this._connect();
        }, delayMs);
    }
}

module.exports = {
    DetectorClient,
    createFrameExtractor,
    decodeFrame,
    parseHeartbeat,
    parseDroneTarget,
    STATE,
    constants: {
        START_FLAG,
        END_FLAG,
        HEADER_LEN,
        TRAILER_LEN,
        MIN_FRAME_LEN,
        MAX_FRAME_LEN,
        TYPE_HEARTBEAT,
        TYPE_DRONE_TARGET,
    },
};
