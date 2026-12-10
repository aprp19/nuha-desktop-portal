import { ShieldCheck } from "lucide-react";
import type { Role } from "../api";

interface Props {
  roles: Role[];
  onPick: (role: Role) => void;
  onCancel: () => void;
}

/** Shown after sign-in when the account has more than one CRM role. */
export function RolePicker({ roles, onPick, onCancel }: Props) {
  return (
    <section id="role-picker">
      <h1>Choose a role</h1>
      <p className="muted">You can change it later in Settings.</p>
      <ul>
        {roles.map((role) => (
          <li key={role.uid}>
            <button className="role" onClick={() => onPick(role)}>
              <ShieldCheck />
              {role.name}
            </button>
          </li>
        ))}
      </ul>
      <button className="ghost" onClick={onCancel}>Cancel</button>
    </section>
  );
}
