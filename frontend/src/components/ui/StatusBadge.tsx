import type { ReactNode } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Cpu,
  HelpCircle,
  Power,
  PowerOff,
  Sliders,
  UserCheck,
  UserX,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import type {
  CommandStatus,
  ConnectionState,
  ControlMode,
  DataQuality,
  PresenceStatus,
  ResourceState,
} from '../../types/contract';

export type BadgeTone = 'mint' | 'forest' | 'sage' | 'warning' | 'danger' | 'info';

export interface StatusBadgeProps {
  tone: BadgeTone;
  label: string;
  icon?: ReactNode;
  title?: string;
  className?: string;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  mint: 'bg-[#A5E8C5] text-[#141A17] border-[#141A17]',
  forest: 'bg-[#18382E] text-[#FFFFFF] border-[#141A17]',
  sage: 'bg-[#DCE7E0] text-[#141A17] border-[#141A17]',
  warning: 'bg-[#FEF0C7] text-[#78350F] border-[#141A17]',
  danger: 'bg-[#FEE2E2] text-[#7F1D1D] border-[#141A17]',
  info: 'bg-[#E0F2FE] text-[#0C4A6E] border-[#141A17]',
};

/** Nhãn trạng thái Eco-Neobrutalism luôn có văn bản + icon rõ ràng, không chỉ dùng màu sắc */
export function StatusBadge({ tone, label, icon, title, className = '' }: StatusBadgeProps) {
  return (
    <span
      title={title ?? label}
      className={`inline-flex items-center gap-1.5 rounded-md border-[1.5px] px-2.5 py-0.5 text-xs font-semibold leading-5 whitespace-nowrap ${TONE_CLASSES[tone]} ${className}`}
    >
      {icon && <span className="shrink-0" aria-hidden="true">{icon}</span>}
      <span>{label}</span>
    </span>
  );
}

export function DataQualityBadge({ quality }: { quality: DataQuality }) {
  switch (quality) {
    case 'COMPLETE':
      return (
        <StatusBadge
          tone="mint"
          label="Đầy đủ (COMPLETE)"
          icon={<CheckCircle2 className="h-3.5 w-3.5" />}
        />
      );
    case 'PARTIAL':
      return (
        <StatusBadge
          tone="warning"
          label="Thiếu một phần (PARTIAL)"
          icon={<AlertTriangle className="h-3.5 w-3.5" />}
        />
      );
    case 'UNKNOWN':
      return (
        <StatusBadge
          tone="sage"
          label="Chưa xác định (UNKNOWN)"
          icon={<HelpCircle className="h-3.5 w-3.5" />}
        />
      );
  }
}

export function ConnectionBadge({ state }: { state: ConnectionState }) {
  switch (state) {
    case 'ONLINE':
      return <StatusBadge tone="mint" label="Trực tuyến" icon={<Wifi className="h-3.5 w-3.5" />} />;
    case 'OFFLINE':
      return <StatusBadge tone="danger" label="Mất kết nối" icon={<WifiOff className="h-3.5 w-3.5" />} />;
    case 'UNKNOWN':
      return <StatusBadge tone="sage" label="Chưa rõ kết nối" icon={<HelpCircle className="h-3.5 w-3.5" />} />;
  }
}

export function PresenceBadge({ status }: { status: PresenceStatus }) {
  switch (status) {
    case 'PRESENT':
      return <StatusBadge tone="mint" label="Có người" icon={<UserCheck className="h-3.5 w-3.5" />} />;
    case 'ABSENT':
      return <StatusBadge tone="sage" label="Vắng mặt" icon={<UserX className="h-3.5 w-3.5" />} />;
    case 'UNKNOWN':
      return <StatusBadge tone="warning" label="Chưa rõ hiện diện" icon={<HelpCircle className="h-3.5 w-3.5" />} />;
  }
}

export function ControlModeBadge({ mode }: { mode: ControlMode }) {
  switch (mode) {
    case 'AUTOMATIC':
      return <StatusBadge tone="forest" label="Tự động" icon={<Cpu className="h-3.5 w-3.5" />} />;
    case 'MANUAL_OVERRIDE':
      return <StatusBadge tone="info" label="Thủ công" icon={<Sliders className="h-3.5 w-3.5" />} />;
    case 'SCHEDULE_FALLBACK':
      return (
        <StatusBadge
          tone="warning"
          label="Dự phòng lịch"
          icon={<CalendarClock className="h-3.5 w-3.5" />}
        />
      );
  }
}

export function ResourceStateBadge({ state }: { state: ResourceState }) {
  switch (state) {
    case 'ON':
      return <StatusBadge tone="mint" label="BẬT (ON)" icon={<Power className="h-3.5 w-3.5" />} />;
    case 'OFF':
      return <StatusBadge tone="sage" label="TẮT (OFF)" icon={<PowerOff className="h-3.5 w-3.5" />} />;
    case 'UNKNOWN':
      return <StatusBadge tone="warning" label="Không rõ" icon={<HelpCircle className="h-3.5 w-3.5" />} />;
  }
}

export function CommandStatusBadge({ status }: { status: CommandStatus | null }) {
  if (!status) {
    return <StatusBadge tone="sage" label="Không có lệnh" icon={<CheckCircle2 className="h-3.5 w-3.5" />} />;
  }
  switch (status) {
    case 'ACKNOWLEDGED':
      return <StatusBadge tone="mint" label="Đã xác nhận" icon={<CheckCircle2 className="h-3.5 w-3.5" />} />;
    case 'PENDING':
      return <StatusBadge tone="warning" label="Đang chờ (Pending)" icon={<Clock className="h-3.5 w-3.5" />} />;
    case 'PARTIAL':
      return <StatusBadge tone="warning" label="Một phần (Partial)" icon={<AlertTriangle className="h-3.5 w-3.5" />} />;
    case 'TIMED_OUT':
      return <StatusBadge tone="danger" label="Quá hạn (Timeout)" icon={<Clock className="h-3.5 w-3.5" />} />;
    case 'ERROR':
      return <StatusBadge tone="danger" label="Lỗi lệnh (Error)" icon={<XCircle className="h-3.5 w-3.5" />} />;
    case 'SUPERSEDED':
      return <StatusBadge tone="sage" label="Đã bị thay thế" icon={<HelpCircle className="h-3.5 w-3.5" />} />;
  }
}
