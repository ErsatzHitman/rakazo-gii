import type { TouchEvent } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useEventListener } from "../../../lib/use-event-listener";
import { isComposingKey } from "../shell-shortcuts";

const MOBILE_SIDEBAR_SWIPE_EDGE_PX = 32;
const MOBILE_SIDEBAR_SWIPE_DISTANCE_PX = 56;

type DrawerSwipe = {
  drawer: HTMLElement;
  scrim: HTMLElement;
  startX: number;
  startY: number;
  startedAt: number;
  width: number;
  direction: number;
  open: boolean;
};

function isDesktop() {
  return window.matchMedia("(min-width: 768px)").matches;
}

function isRtl() {
  return document.documentElement.getAttribute("dir") === "rtl";
}

/** The phone sidebar drawer, opened by its button or a swipe in from the leading edge. */
export function useMobileSidebar() {
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (mobileSidebarOpen) {
      document.querySelector<HTMLElement>("[data-sidebar-drawer]")?.focus({ preventScroll: true });
    } else if (restoreFocus.current) {
      restoreFocus.current = false;
      const trigger = document.querySelector<HTMLButtonElement>("[data-navigation-trigger]");
      const computerClose = document.querySelector<HTMLButtonElement>("[data-computer-close]");
      const target =
        computerClose ??
        (trigger?.closest("[inert]")
          ? document.querySelector<HTMLElement>('aside[data-panel]:not([data-panel="closed"])')
          : trigger);
      target?.focus({ preventScroll: true });
    }
  }, [mobileSidebarOpen]);
  const swipeRef = useRef<DrawerSwipe | null>(null);
  function releaseSwipe() {
    const swipe = swipeRef.current;
    swipeRef.current = null;
    if (!swipe) return;
    delete swipe.drawer.dataset.dragging;
    delete swipe.scrim.dataset.dragging;
    swipe.drawer.style.removeProperty("translate");
    swipe.scrim.style.removeProperty("opacity");
  }

  const [desktop] = useState(() => window.matchMedia("(min-width: 768px)"));
  const closeMobileSidebar = () => {
    if (desktop.matches) {
      releaseSwipe();
      setMobileSidebarOpen(false);
    }
  };
  useEffect(closeMobileSidebar, []);
  useEventListener(desktop, "change", closeMobileSidebar);
  // Bubbling, so a control inside the drawer that handles Escape first (and prevents the default)
  // keeps it open. The key is consumed here (default prevented) so the Escape handlers on window,
  // like the reply preview's and the transcript's, leave their drafts alone.
  useEventListener(document, "keydown", (event) => {
    if (event.key !== "Escape" || isComposingKey(event) || event.defaultPrevented) return;
    if (!mobileSidebarOpen || isDesktop()) return;
    event.preventDefault();
    restoreFocus.current = true;
    setMobileSidebarOpen(false);
  });

  const swipeHandlers = {
    onTouchStartCapture: (event: TouchEvent) => {
      releaseSwipe();
      if (event.touches.length !== 1 || isDesktop()) return;
      // A popup's touches bubble through React even though it sits outside the shell.
      const shell = event.currentTarget;
      if (!(event.target instanceof Node) || !shell.contains(event.target)) return;
      const touch = event.touches[0];
      if (!touch) return;
      const direction = isRtl() ? -1 : 1;
      const edgeDistance = direction === 1 ? touch.clientX : window.innerWidth - touch.clientX;
      if (!mobileSidebarOpen && edgeDistance > MOBILE_SIDEBAR_SWIPE_EDGE_PX) return;
      const drawer = shell.querySelector<HTMLElement>("[data-sidebar-drawer]");
      const scrim = shell.querySelector<HTMLElement>("[data-sidebar-scrim]");
      if (!drawer || !scrim) return;
      swipeRef.current = {
        drawer,
        scrim,
        direction,
        startX: touch.clientX,
        startY: touch.clientY,
        startedAt: event.timeStamp,
        width: drawer.offsetWidth,
        open: mobileSidebarOpen,
      };
    },
    onTouchMoveCapture: (event: TouchEvent) => {
      const swipe = swipeRef.current;
      const touch = event.touches[0];
      if (!swipe || !touch) return;
      const travel = (touch.clientX - swipe.startX) * swipe.direction;
      const vertical = Math.abs(touch.clientY - swipe.startY);
      if (Math.max(Math.abs(travel), vertical) < 6) return;
      if (vertical > Math.abs(travel) || event.touches.length !== 1) {
        releaseSwipe();
        return;
      }
      const { drawer, scrim, width, open, direction } = swipe;
      const visible = Math.min(width, Math.max(0, (open ? width : 0) + travel));
      // Let the finger own the transform without re-rendering the shell on every frame.
      drawer.dataset.dragging = "";
      scrim.dataset.dragging = "";
      drawer.style.translate = `${direction * (visible - width)}px`;
      scrim.style.opacity = String(visible / width);
    },
    onTouchEndCapture: (event: TouchEvent) => {
      const swipe = swipeRef.current;
      releaseSwipe();
      const touch = event.changedTouches[0];
      if (!swipe || !touch || mobileSidebarOpen !== swipe.open || isDesktop()) return;
      const horizontal = (touch.clientX - swipe.startX) * swipe.direction * (swipe.open ? -1 : 1);
      const vertical = Math.abs(touch.clientY - swipe.startY);
      const flick = horizontal >= 24 && horizontal > (event.timeStamp - swipe.startedAt) * 0.55;
      if (
        horizontal > vertical * 1.25 &&
        (horizontal >= MOBILE_SIDEBAR_SWIPE_DISTANCE_PX || flick)
      ) {
        restoreFocus.current = swipe.open;
        setMobileSidebarOpen(!swipe.open);
      }
    },
    onTouchCancelCapture: releaseSwipe,
  };

  return { mobileSidebarOpen, setMobileSidebarOpen, swipeHandlers };
}
