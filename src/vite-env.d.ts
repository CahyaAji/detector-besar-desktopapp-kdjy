type DetectorEvent =
  | 'state'
  | 'malformed'
  | 'connect'
  | 'disconnect'
  | 'reconnecting'
  | 'heartbeat'
  | 'drone'
  | 'unknown'
  | 'error';

type DetectorState = 'stopped' | 'connecting' | 'connected' | 'reconnecting';

interface DetectorStatus {
  state: DetectorState;
  host: string;
  port: number;
  stats: {
    bytesReceived: number;
    framesReceived: number;
    framesFailed: number;
    connectedAt: string | null;
    lastDataAt: string | null;
  } | null;
}

interface DetectorCommandResult extends DetectorStatus {
  ok: boolean;
  error?: string;
}

interface AppConfig {
  detector?: {
    host?: string;
    port?: number;
  };
  filters?: {
    minSignalStrength?: number;
    minConfidence?: number;
    staleTimeoutSec?: number;
    persistenceHits?: number;
    persistenceWindowSec?: number;
  };
  recording?: {
    enabled?: boolean;
    intervalSec?: number;
    retentionMonths?: number;
  };
  map?: {
    mode?: 'online' | 'offline';
    online?: {
      apiKey?: string;
      style?: 'hybrid' | 'streets';
    };
    offline?: {
      styleUrl?: string;
    };
  };
  location?: {
    source?: 'default' | 'detector';
    default?: {
      lat?: number;
      lng?: number;
    };
  };
  coverage?: {
    enabled?: boolean;
    radiusMeters?: number;
  };
  alarm?: {
    enabled?: boolean;
    intervalSec?: number;
  };
}

/** Fields the renderer sends to the main process for recording. */
interface DroneRecordInput {
  uid: string;
  targetId?: number;
  name?: string;
  latitude?: number;
  longitude?: number;
  altitude?: number;
  heading?: number;
  distance?: number;
  signalStrength?: number;
  frequency?: number;
}

interface Window {
  hardwareAPI: {
    pingDevice: () => Promise<any>;
    connectDetector: (host: string, port: number) => Promise<DetectorCommandResult>;
    disconnectDetector: () => Promise<DetectorCommandResult>;
    getDetectorStatus: () => Promise<DetectorStatus>;
    /** Load the persisted UI config from config.json. */
    loadConfig: () => Promise<AppConfig | null>;
    /** Persist the UI config to config.json. */
    saveConfig: (config: AppConfig) => Promise<{ ok: boolean; error?: string; path?: string }>;
    /** Subscribe to a detector event. Returns an unsubscribe function. */
    onDetector: (event: DetectorEvent, callback: (payload: any) => void) => () => void;
    recordDrone: (record: DroneRecordInput) => void;
    /** Paginated drone records from SQLite. Returns { rows, total }. */
    queryRecords: (opts: { page: number; pageSize: number }) => Promise<{ rows: Array<Record<string, any>>; total: number }>;
  }
}
