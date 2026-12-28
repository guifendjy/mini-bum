// @ts-ignore

const MOUNT_FRACTION = 0.8;
const EXIT_DELAY = 100;
// Intersection ratios are rounded by browser geometry implementations.
const RATIO_TOLERANCE = 1e-7;

function observerThreshold(threshold) {
  return threshold * (1 - RATIO_TOLERANCE);
}

/** @internal Convert the desired visible area to an IntersectionObserver threshold. */
export function mountThreshold(target, root) {
  if (target.width <= 0 || target.height <= 0 || root.width <= 0 || root.height <= 0)
    return null;
  return MOUNT_FRACTION *
    (Math.min(target.width, root.width) / target.width) *
    (Math.min(target.height, root.height) / target.height);
}

function viewportSize() {
  return {
    width: document.documentElement.clientWidth,
    height: document.documentElement.clientHeight,
  };
}

function reportCallbackError(error) {
  if (typeof reportError === "function") reportError(error);
  else queueMicrotask(() => { throw error; });
}

function elementsIn(root) {
  return root?.nodeType === 1 ? [root, ...root.querySelectorAll("*")] : [];
}

/** @internal One registration per DOM element, with pooled visibility observers. */
const LIFE_CYCLE_REGISTRY = {
  registry: new WeakMap(),
  // Suspended conditional content remains weakly registered until restored
  // or disposed. Only live/pending registrations need global observers.
  active: new Set(),
  groups: new Map(),
  mutationObserver: null,
  resizeObserver: null,
  viewport: null,
  hasSuspended: false,

  register({ element, onMount, replayOnVisible = false }) {
    if (this.registry.has(element)) return;
    const record = {
      element,
      onMount,
      replayOnVisible,
      cleanup: null,
      mounted: false,
      hasMounted: false,
      suspended: false,
      group: null,
      registration: 0,
      hasEntry: false,
      intersecting: false,
      debounceTimer: null,
      confirmExit: false,
    };
    this.registry.set(element, record);
    this.activate(record);
  },

  activate(record) {
    if (this.active.has(record)) return;
    this.initializeObservers();
    this.active.add(record);
    record.suspended = false;
    if (record.mounted && !record.replayOnVisible) return;
    this.resizeObserver?.observe(record.element, { box: "border-box" });
    // An initial observer entry supplies geometry without a synchronous
    // target layout read during Element.render().
    this.observe(record, null);
  },

  unregister(element) {
    const record = this.registry.get(element);
    if (!record) return;
    this.registry.delete(element);
    this.deactivate(record);
    this.executeUnmount(record);
  },

  deactivate(record) {
    this.stopVisibility(record);
    this.active.delete(record);
    if (!this.active.size) this.disconnectObservers();
  },

  cancelExit(record) {
    clearTimeout(record.debounceTimer);
    record.debounceTimer = null;
    record.confirmExit = false;
  },

  stopVisibility(record) {
    this.cancelExit(record);
    this.unobserve(record);
    if (record.element !== document.documentElement)
      this.resizeObserver?.unobserve(record.element);
  },

  observe(record, threshold) {
    if (record.group?.threshold === threshold) return;
    this.unobserve(record);
    let group = this.groups.get(threshold);
    if (!group) {
      group = { threshold, count: 0, observer: null, revision: 0, removed: new WeakSet() };
      group.observer = new IntersectionObserver(
        entries => this.handleIntersection(group, entries),
        { threshold: threshold === null ? [0] : [0, observerThreshold(threshold)] },
      );
      this.groups.set(threshold, group);
    }
    // Firefox can timestamp a valid first entry at the start of the frame,
    // before observe(). Track registrations instead of comparing clocks.
    if (group.removed.delete(record.element)) {
      // A pooled observer may still have queued entries for the old target.
      // Keep peer notifications without calling user hooks during registration.
      const entries = group.observer.takeRecords();
      const revision = group.revision;
      if (entries.length)
        queueMicrotask(() => this.handleIntersection(group, entries, revision));
    }
    record.group = group;
    record.registration = ++group.revision;
    record.hasEntry = false;
    group.count++;
    group.observer.observe(record.element);
  },

  unobserve(record) {
    const group = record.group;
    if (!group) return;
    record.group = null;
    group.observer.unobserve(record.element);
    if (--group.count === 0) {
      group.observer.disconnect();
      this.groups.delete(group.threshold);
    } else group.removed.add(record.element);
  },

  refresh(record) {
    if (!record.group || !record.hasEntry) return;
    this.cancelExit(record);
    // A zero-size target can report an intersection ratio of one. Force a
    // fresh entry even when it is still using the discovery observer.
    if (record.group.threshold === null) this.unobserve(record);
    this.observe(record, null);
  },

  handleIntersection(group, entries, revision = group.revision) {
    for (const entry of entries) {
      const record = this.registry.get(entry.target);
      if (!record || record.group !== group || record.registration > revision) continue;
      record.hasEntry = true;
      const target = entry.boundingClientRect;
      // The implicit observer root can report a larger top-level viewport
      // inside an iframe. Its own document viewport also limits visibility.
      const root = entry.rootBounds;
      const viewport = this.viewport || viewportSize();
      const threshold = mountThreshold(target, root ? {
        width: Math.min(root.width, viewport.width),
        height: Math.min(root.height, viewport.height),
      } : viewport);
      const hasArea = target.width > 0 && target.height > 0;
      record.intersecting = record.element.isConnected && entry.isIntersecting && hasArea;

      if (record.intersecting) {
        // Even partial reentry cancels pending cleanup.
        this.cancelExit(record);
        const visible = threshold !== null && entry.intersectionRatio >= observerThreshold(threshold) &&
          entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0;
        if (visible && !record.mounted) this.executeMount(record);
      } else if (record.mounted && record.replayOnVisible) {
        if (record.confirmExit) {
          record.confirmExit = false;
          this.executeUnmount(record);
        } else this.scheduleExit(record);
      }

      // Resizing may change the achievable intersection ratio. Reassign the
      // observer to the exact new threshold if the hook still needs it.
      if (record.group === group && group.threshold !== threshold)
        this.observe(record, threshold);
    }
  },

  scheduleExit(record) {
    if (record.debounceTimer !== null) return;
    record.debounceTimer = setTimeout(() => {
      record.debounceTimer = null;
      if (!record.intersecting && record.mounted && record.group) {
        // Ask for a fresh native intersection entry before cleanup. A
        // reentry just before the timer fired might not have been reported yet.
        const threshold = record.group.threshold;
        record.confirmExit = true;
        this.unobserve(record);
        this.observe(record, threshold);
      }
    }, EXIT_DELAY);
  },

  executeMount(record) {
    record.hasMounted = true;
    record.mounted = true;
    if (!record.replayOnVisible) this.stopVisibility(record);
    try {
      const cleanup = record.onMount(record.element);
      if (typeof cleanup === "function") {
        // A mount callback may synchronously dispose its owner.
        if (record.mounted) record.cleanup = cleanup;
        else cleanup();
      }
    } catch (error) {
      reportCallbackError(error);
    }
  },

  executeUnmount(record) {
    record.mounted = false;
    const cleanup = record.cleanup;
    record.cleanup = null;
    if (cleanup) {
      try { cleanup(); }
      catch (error) { reportCallbackError(error); }
    }
  },

  // Retained conditional ranges are detached deliberately. Keep their
  // registrations so replay hooks can run when they are restored.
  suspendRange(instance, { preserveMount = false } = {}) {
    if (!this.active.size && !this.hasSuspended) return;
    const roots = instance.end ? instance.nodes() : [instance.element];
    const elements = roots.flatMap(elementsIn);
    for (const element of elements) {
      const record = this.registry.get(element);
      if (!record || element.isConnected) continue;
      if (this.active.has(record)) {
        record.suspended = true;
        this.hasSuspended = true;
        this.deactivate(record);
      }
      if (record.suspended && !preserveMount) this.executeUnmount(record);
    }
  },

  resumeRange(instance) {
    if (!this.hasSuspended) return;
    const roots = instance.end ? instance.nodes() : [instance.element];
    for (const element of roots.flatMap(elementsIn)) {
      const record = this.registry.get(element);
      if (!record?.suspended) continue;
      record.suspended = false;
      // A once-only hook that was already mounted and cleaned up stays done.
      if (record.mounted || !record.hasMounted || record.replayOnVisible)
        this.activate(record);
    }
  },

  handleRemoval(mutations) {
    if (!this.active.size) return;
    for (const { removedNodes } of mutations) {
      for (const root of removedNodes) {
        // Moving an existing keyed node within the document is not removal.
        if (root.nodeType !== 1 || root.isConnected) continue;
        for (const element of elementsIn(root)) {
          const record = this.registry.get(element);
          if (record && this.active.has(record) && !element.isConnected)
            this.unregister(element);
        }
      }
    }
  },

  refreshViewport() {
    const size = viewportSize();
    if (this.viewport?.width === size.width && this.viewport?.height === size.height) return;
    this.viewport = size;
    for (const record of this.active) this.refresh(record);
  },

  onViewportResize: () => LIFE_CYCLE_REGISTRY.refreshViewport(),

  initializeObservers() {
    if (this.mutationObserver) return;
    this.viewport = viewportSize();
    this.mutationObserver = new MutationObserver(mutations => this.handleRemoval(mutations));
    this.mutationObserver.observe(document, { childList: true, subtree: true });
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(entries => {
        this.refreshViewport();
        for (const { target } of entries) {
          const record = this.registry.get(target);
          if (record) this.refresh(record);
        }
      });
      // Also account for viewport width changes caused by scrollbar changes.
      this.resizeObserver.observe(document.documentElement, { box: "border-box" });
    }
    window.addEventListener("resize", this.onViewportResize);
  },

  disconnectObservers() {
    this.mutationObserver?.disconnect();
    this.resizeObserver?.disconnect();
    this.mutationObserver = null;
    this.resizeObserver = null;
    window.removeEventListener("resize", this.onViewportResize);
  },
};

export default LIFE_CYCLE_REGISTRY;
