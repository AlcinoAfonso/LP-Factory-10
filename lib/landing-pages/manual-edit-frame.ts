import { manualEditTextLimit } from "./manual-edit-protocol";

// Installed in the opaque preview after opening the document, before writing authored content.
export const installManualEdit = String.raw`
  function installManualEdit(port) {
    const post = port.postMessage.bind(port);
    const limit = ${manualEditTextLimit};
    const heading = "h1,h2,h3,h4,h5,h6,[role=heading]";
    const excluded = "script,style,noscript,template,svg,math,textarea,input,select,option,[contenteditable],[hidden],[aria-hidden=true]";
    const ids = new WeakMap();
    const targets = new Map();
    const edited = new Set();
    let nextTargetId = 0;
    let selected = null;
    let clearOutline = () => {};

    function textRange(node) {
      if (!node.parentElement || node.parentElement.closest(excluded) ||
          getComputedStyle(node.parentElement).visibility !== "visible") return null;
      if (!ids.has(node) && (!node.data.trim() || node.data.trim().length > limit)) return null;
      const range = document.createRange();
      range.selectNodeContents(node);
      return range;
    }

    function select(node, scroll) {
      let id = ids.get(node);
      if (id && !valid(targets.get(id))) {
        invalidate(id);
        id = undefined;
      }
      if (!id) {
        const text = node.data.trim();
        if (!text || text.length > limit) return;
        id = ++nextTargetId;
        ids.set(node, id);
        targets.set(id, { node, original: node.data, text, expected: node.data });
      }
      selected = node;
      const element = node.parentElement;
      clearOutline();
      const properties = ["outline-width", "outline-style", "outline-color", "outline-offset"];
      const previous = properties.map(property => [property, element.style.getPropertyValue(property), element.style.getPropertyPriority(property)]);
      const outline = ["2px", "dashed", "#4876e1", "3px"];
      properties.forEach((property, index) => element.style.setProperty(property, outline[index], "important"));
      clearOutline = () => previous.forEach(([property, value, priority]) => element.style.setProperty(property, value, priority));
      if (scroll) element.scrollIntoView({block: "nearest", inline: "nearest"});
      post({ type: "selection", id, text: targets.get(id).text, heading: Boolean(element.closest(heading)) });
    }

    function selectByOrder(direction) {
      const body = document.body;
      if (!body) return;
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, node => {
        return textRange(node)?.getClientRects().length ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      });
      if (selected && body.contains(selected)) walker.currentNode = selected;
      const previous = direction === "previous";
      let node = previous ? walker.previousNode() : walker.nextNode();
      if (!node) {
        walker.currentNode = body;
        node = previous ? walker.lastChild() : walker.nextNode();
      }
      if (node) select(node, true);
      else post({ type: "empty" });
    }

    addEventListener("click", event => {
      if (!event.isTrusted || event.button !== 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      let element = event.target;
      if (!(element instanceof HTMLElement) || element.closest(excluded + ",img,picture,video,audio,canvas")) return;
      let fallback = null;
      for (; element && element !== document.documentElement; element = element.parentElement) {
        for (const node of element.childNodes) {
          if (node.nodeType !== Node.TEXT_NODE) continue;
          const rects = textRange(node)?.getClientRects();
          if (!rects?.length) continue;
          if (Array.from(rects).some(rect => event.clientX >= rect.left && event.clientX <= rect.right &&
              event.clientY >= rect.top && event.clientY <= rect.bottom)) {
            select(node, false);
            return;
          }
          if (element === event.target) fallback ??= node;
        }
      }
      if (fallback) select(fallback, false);
    }, true);

    addEventListener("keydown", event => {
      if (!event.isTrusted || event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        post({ type: "close" });
      } else if ((event.key === "Enter" || event.key === " ") && event.target instanceof HTMLElement &&
          event.target.matches("a,button,summary,[role=button]")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const walker = document.createTreeWalker(event.target, NodeFilter.SHOW_TEXT, node =>
          textRange(node)?.getClientRects().length ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP);
        const node = walker.nextNode();
        if (node) select(node, false);
      }
    }, true);

    function valid(target) {
      return target.node.isConnected && target.node.data === target.expected;
    }

    function invalidate(id) {
      const { node } = targets.get(id);
      targets.delete(id);
      edited.delete(id);
      ids.delete(node);
      if (selected === node) {
        selected = null;
        clearOutline();
        clearOutline = () => {};
      }
      post({ type: "unavailable", id });
    }

    const observer = new MutationObserver(() => {
      for (const id of edited) if (!valid(targets.get(id))) invalidate(id);
    });
    observer.observe(document, { subtree: true, childList: true, characterData: true });

    port.onmessage = ({ data }) => {
      if (data?.type === "select" && (data.direction === "next" || data.direction === "previous")) {
        selectByOrder(data.direction);
      } else if (data?.type === "text" && Number.isSafeInteger(data.id) && typeof data.text === "string" && data.text.length <= limit) {
        const id = data.id;
        const target = targets.get(id);
        if (!target) return;
        if (!valid(target) || target.node.parentElement?.closest(excluded)) {
          invalidate(id);
          return;
        }
        const before = target.original.match(/^\s*/)[0];
        const after = target.original.match(/\s*$/)[0];
        target.expected = data.text === target.text ? target.original : before + data.text + after;
        target.node.data = target.expected;
        if (target.expected === target.original) edited.delete(id);
        else edited.add(id);
      }
    };
    return () => post({ type: "ready" });
  }
`;
