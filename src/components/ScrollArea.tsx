import * as Area from "@radix-ui/react-scroll-area";
import type { ReactNode } from "react";

/** shadcn-style scroll area: a slim, rounded scrollbar that fades in on hover and out when idle. */
export function ScrollArea({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <Area.Root className={`scroll-root ${className}`} type="hover" scrollHideDelay={700}>
      <Area.Viewport className="scroll-viewport">{children}</Area.Viewport>
      <Area.Scrollbar orientation="vertical" className="scroll-bar">
        <Area.Thumb className="scroll-thumb" />
      </Area.Scrollbar>
    </Area.Root>
  );
}
