import { CheckCheck, Trash2, X } from "lucide-react";
import type { PortalNotification } from "../api";
import { ScrollArea } from "./ScrollArea";

interface Props {
  items: PortalNotification[];
  onOpen: (item: PortalNotification) => void; // opens the link, and marks it read
  onMarkRead: (item: PortalNotification) => void;
  onMarkAll: () => void;
  onClear: (item: PortalNotification) => void; // hides one
  onClearAll: () => void;
  onClose: () => void;
}

function ago(iso: string) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 1440)}d`;
}

export default function NotificationsPanel({ items, onOpen, onMarkRead, onMarkAll, onClear, onClearAll, onClose }: Props) {
  const unread = items.filter((item) => !item.read).length;
  return (
    <aside>
      <ScrollArea>
      <div className="scroll-pad">
      <div className="panel-head">
        <h2>Notifications</h2>
        {unread > 0 && (
          <button className="ghost" title="Mark all as read" aria-label="Mark all as read" onClick={onMarkAll}>
            <CheckCheck />
          </button>
        )}
        {items.length > 0 && (
          <button className="ghost" title="Clear all" aria-label="Clear all notifications" onClick={onClearAll}>
            <Trash2 />
          </button>
        )}
        <button className="ghost" aria-label="Close" onClick={onClose}>
          <X />
        </button>
      </div>
      {items.length === 0 && <p className="muted">No notifications.</p>}
      <ul>
        {items.map((item) => (
          <li key={item.id} className={item.read ? "read" : "unread"}>
            <strong>
              {!item.read && <i className="unread-dot" />}
              {item.title}
              <small className="muted">{ago(item.createdAt)}</small>
            </strong>
            <span className="muted">{item.body}</span>
            <span className="actions">
              {item.url && <button onClick={() => onOpen(item)}>Open</button>}
              {!item.read && <button onClick={() => onMarkRead(item)}>Mark read</button>}
              <button className="ghost clear" title="Clear" aria-label={`Clear ${item.title}`} onClick={() => onClear(item)}>
                <X />
              </button>
            </span>
          </li>
        ))}
      </ul>
      </div>
      </ScrollArea>
    </aside>
  );
}
