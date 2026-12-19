import { CheckCircle2, Loader2, QrCode, RefreshCw, XCircle, PauseCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ConnectionState } from './types';
import type { Tone } from '../components/ui';

/** Plain-English label, tone and icon for each connection state. */
export function describeConnection(state: ConnectionState | undefined): { label: string; tone: Tone; icon: ReactNode } {
  const i = 'size-3.5';
  switch (state) {
    case 'ready': return { label: 'Connected', tone: 'good', icon: <CheckCircle2 className={i} aria-hidden /> };
    case 'qr_required': return { label: 'Scan QR code', tone: 'warning', icon: <QrCode className={i} aria-hidden /> };
    case 'starting':
    case 'authenticated': return { label: 'Connecting…', tone: 'neutral', icon: <Loader2 className={`${i} animate-spin`} aria-hidden /> };
    case 'disconnected':
    case 'reconnecting': return { label: 'Reconnecting', tone: 'warning', icon: <RefreshCw className={i} aria-hidden /> };
    case 'logged_out':
    case 'auth_failure': return { label: 'Logged out', tone: 'critical', icon: <XCircle className={i} aria-hidden /> };
    case 'stopped': return { label: 'Stopped', tone: 'neutral', icon: <PauseCircle className={i} aria-hidden /> };
    default: return { label: 'Unknown', tone: 'neutral', icon: null };
  }
}
