import React from 'react';
import {
  CheckCircle2,
  Clock,
  Loader2,
  Send,
  XCircle,
  Ban,
  WifiOff,
  AlertTriangle,
  Printer,
} from 'lucide-react';
import type { JobStatus, PrinterInfo } from '../types';

export const JobStatusBadge: React.FC<{ status: JobStatus; subText?: string }> = ({ status }) => {
  switch (status) {
    case 'waiting':
      return (
        <span className="badge badge-neutral">
          <Clock size={12} /> Waiting
        </span>
      );
    case 'processing':
      return (
        <span className="badge badge-info">
          <Loader2 size={12} className="spin" /> Processing
        </span>
      );
    case 'submitted':
      return (
        <span className="badge badge-warning">
          <Send size={12} /> Submitted
        </span>
      );
    case 'completed':
      return (
        <span className="badge badge-success">
          <CheckCircle2 size={12} /> Completed
        </span>
      );
    case 'failed':
      return (
        <span className="badge badge-danger">
          <XCircle size={12} /> Failed
        </span>
      );
    case 'cancelled':
      return (
        <span className="badge badge-neutral">
          <Ban size={12} /> Cancelled
        </span>
      );
    default:
      return <span className="badge badge-neutral">{status}</span>;
  }
};

export const PrinterStatusBadge: React.FC<{ printer: PrinterInfo }> = ({ printer }) => {
  if (printer.isInError) {
    return (
      <span className="badge badge-danger">
        <AlertTriangle size={12} /> {printer.statusText}
      </span>
    );
  }
  if (printer.isOffline) {
    return (
      <span className="badge badge-danger">
        <WifiOff size={12} /> Offline
      </span>
    );
  }
  if (printer.isPaused) {
    return (
      <span className="badge badge-warning">
        <AlertTriangle size={12} /> Paused
      </span>
    );
  }
  if (printer.isVirtual) {
    return (
      <span className="badge badge-info">
        <Printer size={12} /> Virtual Ready
      </span>
    );
  }
  return (
    <span className="badge badge-success">
      <CheckCircle2 size={12} /> {printer.statusText || 'Ready'}
    </span>
  );
};
