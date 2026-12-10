import { COMMUNICATION_IMAGE_MAX_BYTES } from "../communication-base/materials";
import {
  manualEditDestinationAttribute, manualEditDestinationLimit, manualEditDestinationPattern,
  manualEditFontLimit, manualEditFontSize, manualEditGenericFonts, manualEditRasterTypes, manualEditSaveLimit,
  manualEditSourceAttribute, manualEditStyleNames, manualEditTextLimit,
} from "./manual-edit-protocol";

// Installed in the opaque preview before authored content. This port never requests files.
export const installManualEdit = String.raw`
  function installManualEdit(port, markup) {
    const post = port.postMessage.bind(port);
    const makeUrl = URL.createObjectURL.bind(URL);
    const releaseUrl = URL.revokeObjectURL.bind(URL);
    const ImageBlob = Blob;
    const heading = "h1,h2,h3,h4,h5,h6,[role=heading]";
    const excluded = "script,style,noscript,template,svg,math,textarea,input,select,option,[contenteditable],[hidden],[aria-hidden=true]";
    const section = "section,[role=region]";
    const destinationAttr = ${JSON.stringify(manualEditDestinationAttribute)};
    const sourceAttr = ${JSON.stringify(manualEditSourceAttribute)};
    const destinationPattern = ${manualEditDestinationPattern};
    const genericFonts = ${JSON.stringify(manualEditGenericFonts)};
    const styleNames = ${JSON.stringify(manualEditStyleNames)};
    const ids = new WeakMap();
    const styles = new WeakMap();
    const reviewSections = new WeakMap();
    const changedDestinations = new WeakSet();
    const authoredFamilies = new Set();
    const targets = new Map();
    const edited = new Set();
    const rewrittenTextNodes = new WeakSet();
    const elementsWithReplacedText = new WeakSet();
    let sequence = 0;
    let sectionSequence = 0;
    let selected = null;
    let context = [];
    let clearOutline = () => {};
    let sourceElements;

    function visible(element) {
      return element && !element.closest(excluded) && getComputedStyle(element).visibility === "visible";
    }

    function textRange(node) {
      if (!visible(node.parentElement)) return null;
      if (!ids.has(node) && (!node.data.trim() || node.data.trim().length > ${manualEditTextLimit})) return null;
      const range = document.createRange();
      range.selectNodeContents(node);
      return range;
    }

    function actionKind(element) {
      if (element.matches("button,[role=button]")) return "button";
      if (!element.matches("a") || !element.hasAttribute(destinationAttr)) return null;
      const css = getComputedStyle(element);
      return css.display.includes("flex") || css.display === "inline-block" ||
        css.backgroundImage !== "none" || hex(css.backgroundColor) ? "button" : "link";
    }

    function elementKind(element) {
      if (element.matches("img")) return "image";
      if (element.matches(section)) return "section";
      return actionKind(element);
    }

    function firstText(element) {
      return document.createTreeWalker(element, NodeFilter.SHOW_TEXT, node =>
        textRange(node)?.getClientRects().length ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP).nextNode();
    }

    function targetFor(node) {
      let id = ids.get(node);
      if (id && !valid(targets.get(id))) {
        invalidate(id);
        id = undefined;
      }
      if (id) return targets.get(id);
      const isText = node.nodeType === Node.TEXT_NODE;
      const element = isText ? node.parentElement : node;
      const kind = isText ? "text" : elementKind(element);
      if (!kind || !visible(element)) return null;
      const target = { id: ++sequence, node, element, kind };
      if (isText) {
        const text = node.data.trim();
        if (!text || text.length > ${manualEditTextLimit}) return null;
        Object.assign(target, { original: node.data, text, expected: node.data, textIndex: textChildren(element).indexOf(node) });
      } else {
        if (kind === "link" || kind === "button") readDestination(target);
      }
      ids.set(node, target.id);
      targets.set(target.id, target);
      return target;
    }

    function readDestination(target) {
      const { element } = target;
      if (changedDestinations.has(element)) return;
      const form = element instanceof HTMLButtonElement && element.type === "submit" ? element.form : null;
      const owner = element.hasAttribute(destinationAttr) ? element : form;
      const destination = owner?.getAttribute(destinationAttr);
      if (!destination || destination.length > ${manualEditDestinationLimit} || !destinationPattern.test(destination)) return;
      if (element.matches("a")) {
        const expectedHref = destination.startsWith("#") ? "about:srcdoc" + destination : null;
        if (element.getAttribute("href") !== expectedHref) return;
      } else {
        const declared = owner.getAttribute(owner === element ? "formaction" : "action");
        if (declared?.trim() !== destination) return;
      }
      target.destination = destination;
      target.destinationOwner = owner;
      target.destinationName = element.matches("a") ? "href" : owner === element ? "formaction" : "action";
      target.link = [attributeState(element, destinationAttr), attributeState(element, "href"),
        attributeState(element, "formaction")];
      if (owner !== element) target.link.push(attributeState(owner, destinationAttr), attributeState(owner, "action"));
    }

    function appearance(element) {
      if (!styles.has(element)) {
        const target = { id: ++sequence, node: element, element, kind: "appearance", originals: new Map(), inline: element.style.cssText };
        styles.set(element, target);
        targets.set(target.id, target);
      }
      return styles.get(element);
    }

    function hex(value) {
      const match = value.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/i);
      if (!match || match[4] === "0") return null;
      return "#" + match.slice(1, 4).map(part => Number(part).toString(16).padStart(2, "0")).join("");
    }

    function knownFamilies() {
      const packaged = Array.from(document.fonts ?? [], face => face.family.replace(/^(['"])(.*)\1$/, "$2"));
      return Array.from(new Set([...genericFonts, ...packaged.filter(family =>
        family.length > 0 && family.length <= ${manualEditFontLimit} && !/[\u0000-\u001f\u007f]/.test(family))])).slice(0, 40);
    }

    function readAppearance(element) {
      const target = appearance(element);
      const css = getComputedStyle(element);
      const prior = property => target.originals.get(property)?.value;
      return {
        id: target.id,
        family: prior("family") ?? css.fontFamily.slice(0, ${manualEditFontLimit}),
        size: prior("size") ?? Math.min(10000, parseFloat(css.fontSize) || 16),
        weight: prior("weight") ?? (parseInt(css.fontWeight, 10) || 400),
        color: prior("color") ?? hex(css.color) ?? "#000000",
        background: target.originals.has("background") ? prior("background") : hex(css.backgroundColor),
        layeredBackground: css.backgroundImage !== "none",
      };
    }

    function describe(target) {
      const { kind, element } = target;
      const label = kind === "section"
        ? (element.querySelector(heading)?.textContent || element.getAttribute("aria-label") || "").trim().slice(0, 120)
        : kind === "text" && element.closest(heading) ? "Trecho do título" : undefined;
      return { id: target.id, kind, label };
    }

    function containingTargets(element) {
      const result = [];
      for (let ancestor = element; ancestor && ancestor !== document.body; ancestor = ancestor.parentElement) {
        if (ancestor instanceof HTMLElement && elementKind(ancestor) && visible(ancestor)) {
          const target = targetFor(ancestor);
          if (target) result.push(target);
        }
        if (result.length === 10) break;
      }
      return result;
    }

    function describeReview(target, textTarget) {
      const { element, kind } = target;
      const owner = element.closest(section + ",header,footer");
      if (owner && !reviewSections.has(owner)) {
        const label = owner.matches("header") ? "Cabeçalho" : owner.matches("footer") ? "Rodapé"
          : (owner.getAttribute("aria-label") || owner.querySelector(heading)?.textContent || "").trim();
        reviewSections.set(owner, { sectionId: ++sectionSequence, sectionLabel: label.slice(0, 120) || "Seção sem título" });
      }
      const group = owner ? reviewSections.get(owner) : { sectionId: 0, sectionLabel: "Página" };
      const label = textTarget?.text ?? (kind === "image" ? element.getAttribute("alt") : kind === "link" ? element.textContent : "");
      return { ...group, elementLabel: label?.trim().slice(0, 120) || undefined };
    }

    function select(target, scroll, choices) {
      if (!target || !valid(target)) return;
      selected = target;
      const { id, kind, element } = target;
      const clickedText = kind === "button" && choices?.find(choice =>
        valid(choice) && choice.kind === "text" && element.contains(choice.node));
      const textTarget = kind === "text" ? target
        : kind === "button" ? clickedText || targetFor(firstText(element) ?? element) : null;
      const currentChoices = choices ?? [target, ...containingTargets(element)];
      context = Array.from(new Map(currentChoices.filter(valid).map(choice => [choice.id, choice])).values());
      clearOutline();
      const styled = kind === "text" || kind === "button" || kind === "section";
      const currentAppearance = styled ? readAppearance(element) : undefined;
      if (currentAppearance) styles.get(element).selection = target;
      const properties = ["outline-width", "outline-style", "outline-color", "outline-offset"];
      const previous = properties.map(property => [property, element.style.getPropertyValue(property), element.style.getPropertyPriority(property)]);
      const outline = ["2px", "dashed", "#4876e1", "3px"];
      properties.forEach((property, index) => element.style.setProperty(property, outline[index], "important"));
      clearOutline = () => previous.forEach(([property, value, priority]) => element.style.setProperty(property, value, priority));
      if (scroll) element.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (kind === "text" && currentAppearance) authoredFamilies.add(currentAppearance.family);
      post({
        type: "selection", id, kind, heading: kind === "text" && Boolean(element.closest(heading)),
        text: textTarget?.text, textId: textTarget?.kind === "text" ? textTarget.id : undefined,
        destination: target.destination, appearance: currentAppearance,
        families: kind === "text" ? knownFamilies() : undefined, choices: context.map(describe), review: describeReview(target, textTarget),
      });
    }

    function selectDirect(text, choices) {
      const primary = choices[0]?.kind === "button" ? choices[0] : text ?? choices[0];
      if (primary) select(primary, false, text ? [primary, text, ...choices] : choices);
    }

    function selectByOrder(direction) {
      const body = document.body;
      if (!body) return;
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, node => {
        const selectable = node.nodeType === Node.TEXT_NODE
          ? textRange(node)?.getClientRects().length
          : node instanceof HTMLElement && elementKind(node) && visible(node) && node.getClientRects().length;
        return selectable ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      });
      if (selected && body.contains(selected.node)) walker.currentNode = selected.node;
      const previous = direction === "previous";
      let node = previous ? walker.previousNode() : walker.nextNode();
      if (!node) {
        walker.currentNode = body;
        node = previous ? walker.lastChild() : walker.nextNode();
      }
      if (node) select(targetFor(node), true);
      else post({ type: "empty" });
    }

    addEventListener("click", event => {
      if (!event.isTrusted || event.button !== 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!(event.target instanceof Element)) return;
      const excludedTarget = event.target.closest(excluded);
      const starting = excludedTarget?.matches("svg")
        ? excludedTarget.closest("button,a,[role=button]")
        : event.target;
      if (!(starting instanceof HTMLElement)) return;
      if (starting.closest(excluded)) return;
      const choices = containingTargets(starting);
      if (starting.matches("img")) {
        select(choices[0], false, choices);
        return;
      }
      let fallback = null;
      for (let current = starting; current && current !== document.body; current = current.parentElement) {
        for (const node of current.childNodes) {
          if (node.nodeType !== Node.TEXT_NODE) continue;
          const rects = textRange(node)?.getClientRects();
          if (!rects?.length) continue;
          if (Array.from(rects).some(rect => event.clientX >= rect.left && event.clientX <= rect.right &&
              event.clientY >= rect.top && event.clientY <= rect.bottom)) {
            selectDirect(targetFor(node), choices);
            return;
          }
          if (current === starting) fallback ??= node;
        }
      }
      selectDirect(fallback && targetFor(fallback), choices);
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
        const text = firstText(event.target);
        selectDirect(text && targetFor(text), containingTargets(event.target));
      }
    }, true);

    function valid(target) {
      if (!target?.node.isConnected) return false;
      if (target.kind === "text") return target.node.data === target.expected;
      if (target.kind === "appearance") {
        return Array.from(target.originals.values()).every(change => stillStyled(target.element, change));
      }
      if (target.link && !target.link.every(attributeUnchanged)) return false;
      if (target.image) {
        const current = imageAttributes(target.element);
        return current.length === target.image.attributes.length && target.image.attributes.every(
          (attribute, index) => attribute.node === current[index].node && attributeUnchanged(attribute),
        );
      }
      return true;
    }

    function invalidate(id) {
      const target = targets.get(id);
      targets.delete(id);
      edited.delete(id);
      if (target.kind === "appearance") {
        styles.delete(target.node);
        if (target.node.isConnected) {
          for (const change of target.originals.values()) {
            if (stillStyled(target.element, change)) restoreStyle(target.element, change);
          }
        }
      } else {
        ids.delete(target.node);
      }
      if (target.link && target.node.isConnected) {
        if (!target.link.every(attributeUnchanged)) changedDestinations.add(target.node);
        restoreAttribute(target.link[0]);
      }
      if (target.image) {
        // On authored changes, restore only the fallback src. Old srcset candidates could
        // override the page's new source. A user reset restores the full untouched set.
        restoreAttribute(target.image.attributes[0]);
        releaseUrl(target.image.url);
      }
      if (selected?.id === id) {
        selected = null;
        clearOutline();
        clearOutline = () => {};
      }
      post({ type: "unavailable", id });
    }

    function mark(id, changed) {
      if (changed) edited.add(id);
      else edited.delete(id);
    }

    function editText(target, value) {
      if (target.kind !== "text" || typeof value !== "string" || value.length > ${manualEditTextLimit}) return;
      processMutations(observer.takeRecords());
      if (!valid(target) || !visible(target.node.parentElement)) {
        if (targets.has(target.id)) invalidate(target.id);
        return;
      }
      const before = target.original.match(/^\s*/)[0];
      const after = target.original.match(/\s*$/)[0];
      target.expected = value === target.text ? target.original : before + value + after;
      target.textValue = value;
      if (target.node.data !== target.expected) {
        target.node.data = target.expected;
        // The native Text.data setter queues exactly one characterData record for this write.
        observer.takeRecords();
      }
      mark(target.id, target.expected !== target.original);
    }

    function styleValue(property, value) {
      if (property === "family" && typeof value === "string") {
        if (knownFamilies().includes(value)) return genericFonts.includes(value) ? value : JSON.stringify(value);
        // The brush can reuse a font stack already read from this preview's CSS.
        if (authoredFamilies.has(value)) return value;
      }
      if (property === "size" && Number.isFinite(value) && value >= ${manualEditFontSize.min} && value <= ${manualEditFontSize.max}) {
        return value + "px";
      }
      if (property === "weight" && Number.isInteger(value) && value >= 1 && value <= 1000) return String(value);
      if (property === "background" && value === "transparent") return value;
      if ((property === "color" || property === "background") && typeof value === "string" && /^#[\da-f]{6}$/i.test(value)) return value;
      return null;
    }

    function editStyle(target, property, value) {
      if (target.kind !== "appearance" || !Object.hasOwn(styleNames, property) || !visible(target.element)) return;
      const cssName = styleNames[property];
      const style = target.element.style;
      const prior = target.originals.get(property);
      if (value === null) {
        if (prior) restoreStyle(target.element, prior);
        target.originals.delete(property);
      } else {
        const cssValue = styleValue(property, value);
        if (cssValue === null) return;
        const original = prior ?? {
          name: cssName,
          value: readAppearance(target.element)[property],
          inline: style.getPropertyValue(cssName), priority: style.getPropertyPriority(cssName),
        };
        style.setProperty(cssName, cssValue, "important");
        target.originals.set(property, { ...original, input: value, cssValue,
          expected: style.getPropertyValue(cssName), expectedPriority: style.getPropertyPriority(cssName) });
      }
      mark(target.id, target.originals.size > 0);
    }

    function editDestination(target, value) {
      if (!target.destination || typeof value !== "string" || value.length > ${manualEditDestinationLimit} ||
          !destinationPattern.test(value)) return;
      // Keep the proposed destination inert inside the private editor.
      const attribute = target.link[0];
      if (value === target.destination) restoreAttribute(attribute);
      else target.element.setAttribute(destinationAttr, value);
      attribute.expected = target.element.getAttribute(destinationAttr);
      mark(target.id, value !== target.destination);
    }

    function stillStyled(element, change) {
      return element.style.getPropertyValue(change.name) === change.expected &&
        element.style.getPropertyPriority(change.name) === change.expectedPriority;
    }

    function restoreStyle(element, change) {
      element.style.setProperty(change.name, change.inline, change.priority);
    }

    function attributeState(node, name) {
      const original = node.getAttribute(name);
      return { node, name, original, expected: original };
    }

    function attributeUnchanged({ node, name, expected }) {
      return node.isConnected && node.getAttribute(name) === expected;
    }

    function restoreAttribute(attribute) {
      if (!attributeUnchanged(attribute) || attribute.original === attribute.expected) return;
      const { node, name, original } = attribute;
      if (original === null) node.removeAttribute(name);
      else node.setAttribute(name, original);
    }

    function imageAttributes(element) {
      const picture = element.parentElement?.tagName === "PICTURE" ? element.parentElement : null;
      const sources = picture ? Array.from(picture.querySelectorAll(":scope > source")) : [];
      return [[element, "src"], [element, "srcset"], ...sources.map(source => [source, "srcset"])]
        .map(([node, name]) => attributeState(node, name));
    }

    function editImage(target, bytes, mime) {
      if (target.kind !== "image" || !(bytes instanceof ArrayBuffer) || bytes.byteLength <= 0 ||
          bytes.byteLength > ${COMMUNICATION_IMAGE_MAX_BYTES} || !${JSON.stringify(manualEditRasterTypes)}.includes(mime)) return;
      const previous = target.image;
      const attributes = previous?.attributes ?? imageAttributes(target.element);
      const url = makeUrl(new ImageBlob([bytes], { type: mime }));
      for (const attribute of attributes) {
        const { node, name } = attribute;
        if (name === "src") node.setAttribute(name, url);
        else node.removeAttribute(name);
        attribute.expected = node.getAttribute(name);
      }
      target.image = { url, attributes };
      if (previous) releaseUrl(previous.url);
      mark(target.id, true);
    }

    function resetImage(target) {
      if (!target.image) return;
      const { attributes, url } = target.image;
      attributes.forEach(restoreAttribute);
      releaseUrl(url);
      target.image = undefined;
      mark(target.id, false);
    }

    function textChildren(parent) {
      return Array.from(parent.childNodes ?? []).filter(child => child.nodeType === Node.TEXT_NODE);
    }

    function sourceMap(root) {
      const map = new Map();
      for (const element of root.querySelectorAll("[" + sourceAttr + "]")) {
        const offset = element.getAttribute(sourceAttr);
        map.set(offset, map.has(offset) ? null : element);
      }
      return map;
    }

    function sourceParentChain(node) {
      const chain = [];
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        chain.push(parent.localName + ":" + (parent.getAttribute(sourceAttr) ?? ""));
      }
      return chain.join("/");
    }

    function snapshot() {
      if (typeof markup !== "string" || !edited.size) return null;
      sourceElements ??= sourceMap(new DOMParser().parseFromString(markup, "text/html"));
      const liveElements = sourceMap(document);
      const changes = [];
      function sourceFor(element) {
        const offset = element.getAttribute(sourceAttr);
        const original = sourceElements.get(offset);
        if (!/^\d+$/.test(offset ?? "") || !original || liveElements.get(offset) !== element ||
            original.localName !== element.localName || sourceParentChain(original) !== sourceParentChain(element)) return null;
        return { original, source: { offset: Number(offset), tag: element.localName } };
      }

      for (const id of edited) {
        const target = targets.get(id);
        if (!valid(target) || !visible(target.element)) return null;
        const anchor = sourceFor(target.element);
        if (!anchor) return null;
        const { source, original } = anchor;
        const add = change => changes.push({ id, change });
        if (target.kind === "text") {
          const index = target.textIndex;
          if (rewrittenTextNodes.has(target.node) || elementsWithReplacedText.has(target.element)) return null;
          if (textChildren(target.element)[index] !== target.node || textChildren(original)[index]?.data !== target.original) return null;
          add({ type: "text", source, index, original: target.original, value: target.textValue });
        } else if (target.kind === "appearance") {
          if (original.style.cssText !== target.inline) return null;
          for (const [property, change] of target.originals) {
            if (!change.expected) return null;
            add({ type: "style", source, property, value: change.input,
              cssFamily: property === "family" ? change.cssValue : undefined });
          }
        } else if (target.image) {
          if (!target.element.complete || target.element.naturalWidth <= 0 || target.element.currentSrc !== target.image.url ||
              !target.image.attributes.every(attribute => sourceFor(attribute.node)?.original.getAttribute(attribute.name) === attribute.original)) return null;
          add({ type: "image", source });
        } else if (target.link) {
          const owner = sourceFor(target.destinationOwner);
          const attribute = target.destinationName;
          if (!owner || owner.original.getAttribute(destinationAttr) !== target.destination) return null;
          if (attribute === "action" && Array.from(target.destinationOwner.elements).filter(element =>
            ["submit", "image"].includes(element.type) && !element.hasAttribute("formaction")).length !== 1) return null;
          add({ type: "destination", source: owner.source, attribute, original: target.destination, value: target.link[0].expected });
        }
        if (changes.length > ${manualEditSaveLimit.changes}) return null;
      }
      return changes;
    }

    function processMutations(records) {
      for (const record of records) {
        // HTML parsing adds children. Rewriting a text node or removing a direct text child
        // can mask a script-owned text slot even when its visible value equals the source.
        if (record.type === "characterData") rewrittenTextNodes.add(record.target);
        else if (record.type === "childList" && Array.from(record.removedNodes).some(node =>
          node.nodeType === Node.TEXT_NODE && node.parentNode !== record.target)) elementsWithReplacedText.add(record.target);
      }
      for (const id of edited) if (!valid(targets.get(id))) invalidate(id);
    }

    const observer = new MutationObserver(processMutations);
    observer.observe(document, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ["style", "src", "srcset", "href", "action", "formaction", destinationAttr],
    });

    addEventListener("pagehide", () => {
      for (const target of targets.values()) if (target.image) releaseUrl(target.image.url);
    }, { once: true });

    port.onmessage = ({ data }) => {
      if (data?.type === "save-snapshot" && Number.isSafeInteger(data.request)) {
        processMutations(observer.takeRecords());
        let changes = null;
        try { changes = snapshot(); } catch { /* fail closed for a source the editor cannot map */ }
        post({ type: "save-snapshot", request: data.request, changes });
        return;
      }
      if (data?.type === "select" && (data.direction === "next" || data.direction === "previous")) {
        selectByOrder(data.direction);
        return;
      }
      if (!Number.isSafeInteger(data?.id)) return;
      const target = targets.get(data.id);
      if (!target) return;
      if (!valid(target)) {
        invalidate(target.id);
        return;
      }
      if (data.type === "locate-change" && edited.has(target.id)) {
        const located = target.kind === "appearance" ? target.selection : target;
        if (valid(located) && visible(target.element)) {
          select(located, false);
          target.element.scrollIntoView({ block: "center", inline: "nearest" });
        }
      }
      else if (data.type === "target" && context.includes(target)) select(target, true, context);
      else if (data.type === "text") editText(target, data.text);
      else if (data.type === "style") editStyle(target, data.property, data.value);
      else if (data.type === "destination") editDestination(target, data.value);
      else if (data.type === "image") editImage(target, data.bytes, data.mime);
      else if (data.type === "image-reset") resetImage(target);
    };
    return () => post({ type: "ready" });
  }
`;
