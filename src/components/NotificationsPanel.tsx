import { X } from "lucide-react";
import type { PortalNotification } from "../api";

interface Props {
  items: PortalNotification[];
  onOpen: (url: string) => void;
  onClose: () => void;
}

export default function NotificationsPanel({ items, onOpen, onClose }: Props) {
  return (
    <aside>
      <div className="panel-head">
        <h2>Notifications</h2>
        <button className="ghost" aria-label="Close" onClick={onClose}>
          <X />
        </button>
      </div>
      {items.length === 0 && <p className="muted">No notifications.</p>}
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <strong>{item.title}</strong>
            <span className="muted">{item.body}</span>
            {item.url && <button onClick={() => onOpen(item.url!)}>Open</button>}
          </li>
        ))}
      </ul>
    </aside>
  );
}
