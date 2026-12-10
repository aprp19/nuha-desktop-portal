import * as m from "motion/react-m";
import logo from "../assets/logo-mark.svg";
import { rise, stagger } from "../motion";

/** Shown right after sign-in while the launcher loads: the Nuha mark with a breathing glow. */
export function Splash() {
  return (
    <m.section id="splash" variants={stagger(0.1)} role="status" aria-live="polite">
      <m.div className="splash-mark" variants={rise}>
        <span className="splash-glow" />
        <img src={logo} alt="Nuha" draggable={false} />
      </m.div>
      <m.p className="muted" variants={rise}>Getting things ready…</m.p>
    </m.section>
  );
}
