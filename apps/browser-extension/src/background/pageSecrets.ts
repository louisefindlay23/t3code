// Runs inside every frame of an agent tab, in the extension's isolated world. Self-contained, as
// `pageAgent` is: the browser serializes it.

export type SecretsCommand =
  /** Marks the password fields, now and before each press, since a press may show what is in one. */
  | "watch"
  /** Turns what secret fields hold into dots, for as long as the agent looks. */
  | "cover"
  /** Puts them back as the user had them. */
  | "uncover"
  /** Lets go of a page that is the user's own again. */
  | "leave";

/**
 * Hides from the agent what a password manager fills in, even once the page shows it as text.
 * `cover` and `uncover` answer whether every secret in the frame was dots at that moment.
 */
export function pageSecrets(command: SecretsCommand): boolean {
  // `pageAgent` goes by it as well. In Chromium the two share nothing but the document.
  const MARK = "data-t3-agent-secret";
  const DOTS = "-webkit-text-security";
  interface Watch {
    /** Kept after the page drops them: the field that takes one's place holds the same. */
    readonly passwords: Set<HTMLInputElement>;
    /** The covered fields, each with its own style's value and priority. */
    readonly covered: Map<HTMLInputElement, readonly [value: string, priority: string]>;
    readonly stop: AbortController;
  }
  const store = window as unknown as { __t3AgentSecrets?: Watch };

  /** `none` when the field shows its characters, and empty when it is not drawn at all. */
  const dotsOf = (field: HTMLInputElement) => getComputedStyle(field).getPropertyValue(DOTS);

  const note = (fields: Iterable<HTMLInputElement>, passwords: Watch["passwords"]) => {
    for (const field of fields) {
      if (field.type !== "password" && /^(none)?$/.test(dotsOf(field))) continue;
      passwords.add(field);
      field.setAttribute(MARK, "");
    }
  };

  const start = (): Watch => {
    const passwords: Watch["passwords"] = new Set();
    const stop = new AbortController();
    // Heard here before the page hears it, so a field it is about to show is still a password's.
    const press = (event: Event) => {
      for (const root of event.composedPath()) {
        if (root instanceof Document || root instanceof ShadowRoot) {
          note(root.querySelectorAll("input"), passwords);
        }
      }
    };
    for (const type of ["pointerdown", "keydown", "click"]) {
      window.addEventListener(type, press, { capture: true, signal: stop.signal });
    }
    return { passwords, covered: new Map(), stop };
  };
  const { passwords, covered, stop } = (store.__t3AgentSecrets ??= start());

  // An extension sees closed roots too: in Firefox on the element, in Chromium by `chrome.dom`.
  interface Chromium {
    readonly dom?: { openOrClosedShadowRoot(element: HTMLElement): ShadowRoot | null };
  }
  const { dom } = (globalThis as { readonly chrome?: Chromium }).chrome ?? {};
  const rootOf = (element: Element & { readonly openOrClosedShadowRoot?: ShadowRoot | null }) =>
    element.openOrClosedShadowRoot === undefined && element instanceof HTMLElement
      ? (dom?.openOrClosedShadowRoot(element) ?? element.shadowRoot)
      : element.openOrClosedShadowRoot;

  const inputsIn = (root: ParentNode, found: Array<HTMLInputElement> = []) => {
    found.push(...root.querySelectorAll("input"));
    for (const element of root.querySelectorAll("*")) {
      const inner = rootOf(element);
      if (inner) inputsIn(inner, found);
    }
    return found;
  };

  // A password field counts even while it looks like dots: one shown with Firefox's own "Reveal
  // Password" tells a script nothing.
  const secrets = () => {
    const inputs = inputsIn(document);
    note(inputs, passwords);
    const values = new Set(Array.from(passwords, (field) => field.value));
    return inputs.filter(
      (field) =>
        field.value !== "" &&
        (field.hasAttribute(MARK) ||
          values.has(field.value) ||
          // As `pageAgent` tells one, whose text goes by the same rule.
          /password|one-time-code|cc-(number|csc)/i.test(field.getAttribute("autocomplete") ?? "")),
    );
  };

  const uncover = () => {
    for (const [field, [value, priority]] of covered) {
      field.style.setProperty(DOTS, value, priority);
      if (field.getAttribute("style") === "") field.removeAttribute("style");
    }
    covered.clear();
  };

  switch (command) {
    case "watch":
      note(inputsIn(document), passwords);
      return true;

    case "cover": {
      const fields = secrets();
      for (const field of fields) {
        field.setAttribute(MARK, "");
        if (covered.has(field)) continue;
        const { style } = field;
        covered.set(field, [style.getPropertyValue(DOTS), style.getPropertyPriority(DOTS)]);
        style.setProperty(DOTS, "disc", "important");
      }
      return fields.every((field) => dotsOf(field) !== "none");
    }

    case "uncover": {
      const kept = secrets().every((field) => covered.has(field) && dotsOf(field) !== "none");
      uncover();
      return kept;
    }

    case "leave":
      uncover();
      stop.abort();
      delete store.__t3AgentSecrets;
      for (const field of inputsIn(document)) field.removeAttribute(MARK);
      return true;
  }
}
