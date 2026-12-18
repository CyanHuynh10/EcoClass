import { AlertTriangle, CheckCircle2, Cpu, Sliders, UserCheck, Wifi, WifiOff } from 'lucide-react';
import type { Classroom, RoomStatus } from '../../types/contract';
import { formatWarningCode } from '../../utils/format';
import { Card, CardHeader } from '../ui';

export interface RoomFleetSummaryProps {
  rooms: RoomStatus[];
  classrooms: Classroom[];
}

export function RoomFleetSummary({ rooms, classrooms }: RoomFleetSummaryProps) {
  const totalRooms = rooms.length;
  const onlineCount = rooms.filter((r) => r.connection === 'ONLINE').length;
  const offlineCount = rooms.filter((r) => r.connection === 'OFFLINE').length;
  const unknownConnCount = rooms.filter((r) => r.connection === 'UNKNOWN').length;

  const presentCount = rooms.filter((r) => r.presence === 'PRESENT').length;
  const autoCount = rooms.filter((r) => r.controlMode === 'AUTOMATIC').length;
  const overrideCount = rooms.filter((r) => r.controlMode === 'MANUAL_OVERRIDE').length;
  const fallbackCount = rooms.filter((r) => r.controlMode === 'SCHEDULE_FALLBACK').length;

  const roomNameMap = new Map(classrooms.map((c) => [c.roomId, c.name]));

  const activeWarnings = rooms.flatMap((room) =>
    room.warningCodes.map((code) => ({
      key: `${room.roomId}-${code}`,
      roomName: roomNameMap.get(room.roomId) ?? room.roomId,
      code,
      label: formatWarningCode(code),
    })),
  );

  return (
    <Card className="flex flex-col gap-4">
      <CardHeader
        title="Tổng hợp trạng thái phòng"
        subtitle={`${totalRooms} phòng trong phạm vi hiện hành`}
      />

      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-md border-2 border-[#141A17] bg-[#A5E8C5]/60 p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#18382E]">
            <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Trực tuyến</span>
          </div>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-[#141A17]">
            {onlineCount}/{totalRooms}
          </p>
        </div>

        <div
          className={`rounded-md border-2 border-[#141A17] p-3 ${
            offlineCount > 0 ? 'bg-[#FEE2E2]' : 'bg-[#F3F5F4]'
          }`}
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141A17]">
            <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Mất kết nối</span>
          </div>
          <p
            className={`mt-1 font-display text-2xl font-bold tabular-nums ${
              offlineCount > 0 ? 'text-[#7F1D1D]' : 'text-[#141A17]'
            }`}
          >
            {offlineCount}
          </p>
          {unknownConnCount > 0 && (
            <p className="text-[11px] text-[#18382E]">Chưa rõ kết nối: {unknownConnCount}</p>
          )}
        </div>

        <div className="rounded-md border-2 border-[#141A17] bg-[#FFFFFF] p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#18382E]">
            <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Có người</span>
          </div>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-[#141A17]">
            {presentCount}
          </p>
        </div>

        <div className="rounded-md border-2 border-[#141A17] bg-[#DCE7E0]/70 p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#18382E]">
            <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Tự động / Thủ công</span>
          </div>
          <p className="mt-1 font-display text-2xl font-bold tabular-nums text-[#141A17]">
            {autoCount} / {overrideCount}
          </p>
          {fallbackCount > 0 && (
            <p className="text-[11px] font-semibold text-[#78350F]">
              Dự phòng lịch: {fallbackCount}
            </p>
          )}
        </div>
      </div>

      <div className="border-t-2 border-[#141A17]/15 pt-3">
        <div className="flex items-center justify-between">
          <h3 className="font-heading text-xs font-bold uppercase tracking-wide text-[#18382E]">
            Cảnh báo vận hành ({activeWarnings.length})
          </h3>
          <Sliders className="h-3.5 w-3.5 text-[#18382E]/70" aria-hidden="true" />
        </div>

        {activeWarnings.length === 0 ? (
          <div className="mt-2.5 flex items-center gap-2 rounded-md border-[1.5px] border-[#141A17] bg-[#A5E8C5]/40 px-3 py-2 text-xs text-[#141A17]">
            <CheckCircle2 className="h-4 w-4 text-[#18382E] shrink-0" aria-hidden="true" />
            <span>Không có cảnh báo kết nối hoặc lệnh lỗi trong phạm vi này.</span>
          </div>
        ) : (
          <ul className="mt-2.5 space-y-2 max-h-40 overflow-y-auto pr-1">
            {activeWarnings.map((item) => (
              <li
                key={item.key}
                className="flex items-start gap-2 rounded-md border-[1.5px] border-[#141A17] bg-[#FEF0C7] px-2.5 py-2 text-xs text-[#78350F]"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-semibold text-[#141A17] truncate">{item.roomName}</p>
                  <p>{item.label}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
