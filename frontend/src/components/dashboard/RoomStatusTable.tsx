import { Link } from 'react-router-dom';
import { ArrowUpRight, AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { Classroom, RoomStatus } from '../../types/contract';
import { formatTimeVN, formatWarningCode } from '../../utils/format';
import {
  Card,
  CardHeader,
  CommandStatusBadge,
  ConnectionBadge,
  ControlModeBadge,
  PresenceBadge,
  ResourceStateBadge,
} from '../ui';

export interface RoomStatusTableProps {
  rooms: RoomStatus[];
  classrooms: Classroom[];
}

/** Bảng trạng thái chi tiết từng phòng học và thiết bị (Desired vs Reported, CommandStatus, observedAt VN) */
export function RoomStatusTable({ rooms, classrooms }: RoomStatusTableProps) {
  const roomMeta = new Map(classrooms.map((c) => [c.roomId, c]));

  return (
    <Card padded={false} className="overflow-hidden">
      <div className="border-b-2 border-[#141A17] bg-[#FFFFFF] px-5 py-4">
        <CardHeader
          title="Trạng thái chi tiết phòng học và thiết bị"
          subtitle="Phân biệt rõ Desired State, Reported State, kết nối cảm biến và trạng thái lệnh"
        />
      </div>

      <div className="w-full overflow-x-auto">
        <table className="w-full min-w-[820px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b-2 border-[#141A17] bg-[#DCE7E0] text-[#141A17]">
              <th scope="col" className="px-4 py-3 font-heading text-xs font-bold uppercase tracking-wide">
                Phòng học
              </th>
              <th scope="col" className="px-4 py-3 font-heading text-xs font-bold uppercase tracking-wide">
                Kết nối & Hiện diện
              </th>
              <th scope="col" className="px-4 py-3 font-heading text-xs font-bold uppercase tracking-wide">
                Chế độ điều khiển
              </th>
              <th scope="col" className="px-4 py-3 font-heading text-xs font-bold uppercase tracking-wide">
                Thiết bị (Desired → Reported · Lệnh)
              </th>
              <th scope="col" className="px-4 py-3 font-heading text-xs font-bold uppercase tracking-wide">
                Cảnh báo
              </th>
            </tr>
          </thead>
          <tbody className="divide-y-[1.5px] divide-[#141A17]/20 bg-[#FFFFFF]">
            {rooms.map((room) => {
              const info = roomMeta.get(room.roomId);
              return (
                <tr key={room.roomId} className="hover:bg-[#F3F5F4]/80 align-top">
                  <td className="px-4 py-3.5">
                    <Link
                      to={`/classrooms/${encodeURIComponent(room.roomId)}`}
                      className="group inline-flex items-center gap-1 font-heading text-sm font-bold text-[#18382E] hover:underline"
                    >
                      <span>{info?.name ?? room.roomId}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    </Link>
                    <p className="mt-0.5 font-mono text-xs text-[#18382E]/80">{room.roomId}</p>
                  </td>

                  <td className="px-4 py-3.5">
                    <div className="flex flex-wrap gap-1.5">
                      <ConnectionBadge state={room.connection} />
                      <PresenceBadge status={room.presence} />
                    </div>
                  </td>

                  <td className="px-4 py-3.5">
                    <ControlModeBadge mode={room.controlMode} />
                  </td>

                  <td className="px-4 py-3.5">
                    <div className="space-y-2">
                      {room.deviceStates.map((device) => (
                        <div
                          key={device.deviceId}
                          className="flex flex-wrap items-center gap-2 rounded-md border-[1.5px] border-[#141A17]/30 bg-[#F3F5F4] px-2.5 py-1.5 text-xs"
                        >
                          <span className="font-mono font-semibold text-[#141A17]">
                            {device.deviceId}
                          </span>
                          <span className="text-[#18382E]/80">
                            Đích: <strong>{device.desired}</strong> →
                          </span>
                          <ResourceStateBadge state={device.reported} />
                          <CommandStatusBadge status={device.commandStatus} />
                          <span className="ml-auto tabular-nums text-[11px] text-[#18382E]/85">
                            Xác nhận: {formatTimeVN(device.observedAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </td>

                  <td className="px-4 py-3.5">
                    {room.warningCodes.length === 0 ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#18382E]">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Ổn định
                      </span>
                    ) : (
                      <ul className="space-y-1">
                        {room.warningCodes.map((code) => (
                          <li
                            key={code}
                            className="inline-flex items-start gap-1 text-xs font-medium text-[#78350F]"
                          >
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>{formatWarningCode(code)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
