// All the launcher's movement is tuned here.
import type { Variants } from "motion/react";

export const spring = { type: "spring", stiffness: 420, damping: 32, mass: 0.8 } as const;

/** The whole window. Its "open"/"closed" state flows down to the parts inside. */
export const windowVariants: Variants = {
  closed: { opacity: 0, scale: 0.95, y: 16, transition: { duration: 0.15, ease: "easeIn" } },
  open: { opacity: 1, scale: 1, y: 0, transition: spring },
};

/** Reveals its children one after another. */
export const stagger = (each: number, delay = 0): Variants => ({
  closed: {},
  open: { transition: { staggerChildren: each, delayChildren: delay } },
});

export const rise: Variants = {
  closed: { opacity: 0, y: 14 },
  open: { opacity: 1, y: 0, transition: spring },
};

/** A wrapper that takes part in the parent's open/closed state without animating itself. */
export const passThrough: Variants = { closed: {}, open: {} };

/** A screen leaving, for example the sign-in view after a successful login. */
export const leave = { opacity: 0, scale: 0.96, y: -10, transition: { duration: 0.18, ease: "easeIn" } } as const;
