import { Box, type BoxProps } from "@chakra-ui/react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type UIEvent,
} from "react";

export interface AtlasTableViewportProps extends Omit<BoxProps, "children"> {
  label: string;
  children: ReactNode;
  fillAvailableHeight?: boolean | "desktop";
}

export function AtlasTableViewport({
  label,
  children,
  onScroll,
  fillAvailableHeight,
  ...props
}: AtlasTableViewportProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [continuation, setContinuation] = useState({
    start: false,
    end: false,
  });

  const measureContinuation = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const overflows = viewport.scrollWidth > viewport.clientWidth + 1;
    const next = {
      start: overflows && viewport.scrollLeft > 1,
      end:
        overflows &&
        viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth - 1,
    };
    setContinuation((current) =>
      current.start === next.start && current.end === next.end ? current : next,
    );
  }, []);

  useEffect(() => {
    measureContinuation();
  });

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measureContinuation);
    observer?.observe(viewport);
    if (viewport.firstElementChild)
      observer?.observe(viewport.firstElementChild);
    window.addEventListener("resize", measureContinuation);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measureContinuation);
    };
  }, [measureContinuation]);

  const handleScroll = (event: UIEvent<HTMLDivElement>) => {
    measureContinuation();
    onScroll?.(event);
  };

  return (
    <Box
      position="relative"
      minW="var(--atlas-layout-zero, 0)"
      flex={
        fillAvailableHeight === "desktop"
          ? { lg: "1" }
          : fillAvailableHeight
            ? "1"
            : undefined
      }
      minH={
        fillAvailableHeight === "desktop"
          ? { lg: "var(--atlas-menu-min-table-height, 160px)" }
          : fillAvailableHeight
            ? "var(--atlas-menu-min-table-height, 160px)"
            : undefined
      }
    >
      <Box
        ref={viewportRef}
        {...props}
        maxH={fillAvailableHeight === true ? "full" : props.maxH}
        css={{ "& > table": { width: "100%" } }}
        role="region"
        aria-label={label}
        tabIndex={0}
        minW="var(--atlas-layout-zero, 0)"
        overflow="auto"
        onScroll={handleScroll}
      >
        {children}
      </Box>
      {continuation.start && (
        <Box
          data-testid="table-continuation-start"
          data-atlas-continuation="start"
          aria-hidden="true"
          pointerEvents="none"
          position="absolute"
          insetBlock="var(--atlas-layout-zero, 0)"
          left="var(--atlas-layout-zero, 0)"
          w="6"
          // Keep pinned identity and its selected edge above the scroll fade.
          zIndex="var(--atlas-layout-continuation-z, 0)"
          transition="var(--atlas-layout-motion, none)"
          style={{
            background:
              "linear-gradient(to left, transparent, var(--atlas-colors-bg-workbench))",
          }}
        />
      )}
      {continuation.end && (
        <Box
          data-testid="table-continuation-end"
          data-atlas-continuation="end"
          aria-hidden="true"
          pointerEvents="none"
          position="absolute"
          insetBlock="var(--atlas-layout-zero, 0)"
          right="var(--atlas-layout-zero, 0)"
          w="6"
          zIndex="var(--atlas-layout-sticky-header-z, 3)"
          transition="var(--atlas-layout-motion, none)"
          style={{
            background:
              "linear-gradient(to right, transparent, var(--atlas-colors-bg-workbench))",
          }}
        />
      )}
    </Box>
  );
}
