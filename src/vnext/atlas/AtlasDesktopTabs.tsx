import { Box, Flex, Button, Icon } from "@chakra-ui/react";
import { Circle, Warning, Prohibit, X } from "@phosphor-icons/react";
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import type { AtlasWorkbenchId } from "./AtlasWorkbenchRegistry";
import type { AtlasWorkbenchStatus } from "./AtlasModuleExit";

export function AtlasDesktopTabs({
  prefix,
  activeModule,
  ids,
  statuses,
  label,
  marker,
  workbenchIcon,
  onNavigate,
  onClose,
}: {
  prefix: string;
  activeModule: AtlasWorkbenchId | null;
  ids: readonly AtlasWorkbenchId[];
  statuses: Partial<Record<AtlasWorkbenchId, AtlasWorkbenchStatus>>;
  label: (id: AtlasWorkbenchId) => string;
  marker: (id: AtlasWorkbenchId) => string;
  workbenchIcon: (id: AtlasWorkbenchId, selected: boolean) => ReactNode;
  onNavigate?: (id: AtlasWorkbenchId) => boolean | void;
  onClose?: (id: AtlasWorkbenchId) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const tabBoxes = useRef(new Map<string, HTMLDivElement>());
  useEffect(() => {
    if (!activeModule) return;
    const item = tabBoxes.current.get(activeModule),
      viewport = strip.current;
    if (!item || !viewport) return;
    const left = item.offsetLeft,
      right = left + item.offsetWidth;
    if (left < viewport.scrollLeft) viewport.scrollLeft = left;
    else if (right > viewport.scrollLeft + viewport.clientWidth)
      viewport.scrollLeft = right - viewport.clientWidth;
  }, [activeModule, ids.length]);
  const tabKeys = (
    event: KeyboardEvent<HTMLButtonElement>,
    id: AtlasWorkbenchId,
  ) => {
    if (event.key === "Delete") {
      event.preventDefault();
      onClose?.(id);
      return;
    }
    if (event.key === "Tab" && !event.shiftKey) {
      const panel = document.getElementById(`${prefix}-panel-${id}`);
      if (panel) {
        event.preventDefault();
        panel.focus();
      }
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const current = ids.indexOf(id);
    const index =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? ids.length - 1
          : event.key === "ArrowRight"
            ? (current + 1) % ids.length
            : (current - 1 + ids.length) % ids.length;
    const next = ids[index];
    event.preventDefault();
    if (next && onNavigate?.(next) !== false)
      document.getElementById(`${prefix}-tab-${next}`)?.focus();
  };
  return (
    <Box
      ref={strip}
      role="tablist"
      aria-label="Màn hình đang mở"
      overflowX="auto"
      minW="var(--atlas-layout-zero, 0)"
      maxW="full"
      position="relative"
      bg="bg.workspace"
      px="sm"
      pt="xs"
      pb="var(--atlas-layout-zero, 0)"
    >
      <Flex
        w="var(--atlas-workspace-tab-content-width, max-content)"
        minW="full"
        gap="var(--atlas-workspace-tab-gap, 3px)"
        px="xs"
        pt="xs"
      >
        {ids.map((id) => (
          <Flex
            key={id}
            ref={(node) => {
              if (node) tabBoxes.current.set(id, node);
              else tabBoxes.current.delete(id);
            }}
            align="center"
            position="relative"
            isolation="isolate"
            px="xs"
            _before={{
              content: '""',
              position: "absolute",
              inset: "var(--atlas-layout-zero, 0)",
              zIndex: "var(--atlas-workspace-tab-background, -1)",
              transform: "skewX(-10deg)",
              borderTopRadius: "control",
              borderWidth: "var(--atlas-layout-edge, 1px)",
              borderBottomWidth:
                id === activeModule
                  ? "var(--atlas-layout-zero, 0)"
                  : "var(--atlas-layout-edge, 1px)",
              borderColor:
                id === activeModule ? "border.strong" : "border.default",
              borderTopWidth:
                id === activeModule
                  ? "var(--atlas-workspace-tab-active-edge, 2px)"
                  : undefined,
              bg: id === activeModule ? "bg.workbench" : "bg.toolbar",
            }}
            pr="xs"
            _hover={{
              _before: {
                bg: id === activeModule ? "bg.workbench" : "bg.context",
              },
            }}
          >
            <Button
              id={`${prefix}-tab-${id}`}
              role="tab"
              aria-selected={id === activeModule}
              aria-controls={`${prefix}-panel-${id}`}
              aria-description={marker(id) || "Nhấn Delete để đóng màn hình"}
              aria-keyshortcuts="Delete"
              tabIndex={id === activeModule ? 0 : -1}
              variant="utility"
              color={id === activeModule ? "fg.brand" : "fg.secondary"}
              fontWeight={id === activeModule ? "semibold" : "normal"}
              h="compact"
              px="sm"
              gap="sm"
              _hover={{ bg: "transparent" }}
              minH="control"
              onClick={() => onNavigate?.(id)}
              onKeyDown={(event) => tabKeys(event, id)}
            >
              {workbenchIcon(id, id === activeModule)}
              {label(id)}
              {marker(id) && (
                <Box
                  as="span"
                  aria-label={marker(id)}
                  color={
                    statuses[id]?.unsaved || statuses[id]?.attention
                      ? "fg.attention"
                      : "status.danger"
                  }
                  title={marker(id)}
                >
                  <Icon
                    asChild
                    boxSize={
                      statuses[id]?.unsaved
                        ? "var(--atlas-workspace-marker-size, 7px)"
                        : "var(--atlas-workspace-status-icon-size, 14px)"
                    }
                  >
                    {statuses[id]?.unsaved ? (
                      <Circle weight="fill" aria-hidden="true" />
                    ) : statuses[id]?.attention ? (
                      <Warning weight="bold" aria-hidden="true" />
                    ) : (
                      <Prohibit weight="bold" aria-hidden="true" />
                    )}
                  </Icon>
                </Box>
              )}
            </Button>
            <Button
              variant="utility"
              aria-label={`Đóng ${label(id)}`}
              title={`Đóng ${label(id)}`}
              tabIndex={-1}
              minW="compact"
              h="compact"
              p="xs"
              _hover={{ bg: "bg.context", color: "fg.primary" }}
              onClick={() => onClose?.(id)}
            >
              <X size={16} aria-hidden="true" />
            </Button>
          </Flex>
        ))}
      </Flex>
    </Box>
  );
}
