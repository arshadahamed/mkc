"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronDown, X } from "lucide-react";

export interface SearchOption {
  value: string;
  label: string;
  /** Shown beside the label and searched too, e.g. the customer's town. */
  hint?: string | null;
}

interface Props {
  /** Form field name; the chosen value is sent in a hidden input so GET filter forms keep working. */
  name: string;
  options: SearchOption[];
  defaultValue?: string;
  /** The "no choice" entry at the top of the list, e.g. "All customers". */
  emptyLabel: string;
  /** Placeholder while typing, e.g. "Type a customer or town". */
  searchPlaceholder?: string;
  /** Accessible name for the input and list. */
  label: string;
  className?: string;
}

/** Long lists stay quick: only this many matches are drawn; typing more narrows it down. */
const MAX_SHOWN = 80;

const norm = (s: string) =>
  s
    .toLocaleLowerCase()
    .replace(/[.,'"()/&-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function Highlight({ text, words }: { text: string; words: string[] }): ReactNode {
  if (!words.length) return text;
  // Longest words first, so "agro" wins over "a" where both match.
  const alts = [...words].sort((a, b) => b.length - a.length).map(escapeRe);
  const parts = text.split(new RegExp(`(${alts.join("|")})`, "ig"));
  return parts.map((p, i) =>
    i % 2 ? (
      <mark key={i} className="rounded-[2px] bg-coconut-soft text-coconut-ink">
        {p}
      </mark>
    ) : (
      p
    ),
  );
}

/**
 * A dropdown you can type into: filters a long list (customers, suppliers) by every word typed,
 * in the name or the hint. Arrow keys and Enter pick; Escape closes; clearing the box means "all".
 * Re-mounts when the URL value changes, so Reset and back/forward always show the right choice.
 */
export function SearchSelect(props: Props) {
  return <SearchSelectInner key={props.defaultValue ?? ""} {...props} />;
}

function SearchSelectInner({ name, options, defaultValue = "", emptyLabel, searchPlaceholder = "Type to search", label, className = "" }: Props) {
  const id = useId();
  const listId = `${id}-list`;
  const [value, setValue] = useState(defaultValue);
  const selected = options.find((o) => o.value === value);
  const [text, setText] = useState(selected?.label ?? "");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const words = useMemo(() => norm(query).split(" ").filter(Boolean), [query]);
  const matches = useMemo(() => {
    if (!words.length) return [{ value: "", label: emptyLabel }, ...options];
    const whole = norm(query);
    return options
      .filter((o) => {
        const hay = norm(`${o.label} ${o.hint ?? ""}`);
        return words.every((w) => hay.includes(w));
      })
      .sort((a, b) => Number(!norm(a.label).startsWith(whole)) - Number(!norm(b.label).startsWith(whole)));
  }, [options, words, query, emptyLabel]);
  const shown = matches.slice(0, MAX_SHOWN);

  useEffect(() => {
    if (open) listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  function choose(o: SearchOption) {
    setValue(o.value);
    setText(o.value ? o.label : "");
    setQuery("");
    setOpen(false);
  }

  function openList() {
    setOpen(true);
    setQuery("");
    // Start on the current choice so arrow keys move from there.
    const at = [{ value: "" }, ...options].findIndex((o) => o.value === value);
    setActive(at > 0 && at < MAX_SHOWN ? at : 0);
  }

  function closeList() {
    setOpen(false);
    setQuery("");
    setText(selected?.label ?? "");
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return openList();
      setActive((a) => (e.key === "ArrowDown" ? Math.min(a + 1, shown.length - 1) : Math.max(a - 1, 0)));
    } else if (e.key === "Enter" && open) {
      // Pick, don't submit the form; a second Enter (list closed) applies the filters.
      e.preventDefault();
      if (shown[active]) choose(shown[active]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      closeList();
    } else if (e.key === "Tab" && open && query && shown[active]) {
      choose(shown[active]);
    }
  }

  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      {/* Its own label rather than <Field>: a list inside a <label> would re-trigger the input on every click. */}
      <label htmlFor={`${id}-input`} className="text-xs font-medium text-ink-3">
        {label}
      </label>
      <div className={`relative w-full ${/\bw-/.test(className) ? "" : "md:w-64"}`}>
      <input type="hidden" name={name} value={value} />
      <input
        ref={inputRef}
        id={`${id}-input`}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && shown[active] ? `${id}-opt-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        value={text}
        placeholder={open ? searchPlaceholder : emptyLabel}
        onChange={(e) => {
          setText(e.target.value);
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={(e) => {
          e.target.select();
          openList();
        }}
        onClick={() => !open && openList()}
        onBlur={() => {
          // An emptied box means "all"; anything else half-typed goes back to the last choice.
          if (!text.trim()) choose({ value: "", label: emptyLabel });
          else closeList();
        }}
        onKeyDown={onKeyDown}
        className="field-input w-full pr-9"
      />
      {value ? (
        <button
          type="button"
          aria-label={`Clear, show ${emptyLabel.toLowerCase()}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            choose({ value: "", label: emptyLabel });
            inputRef.current?.focus();
          }}
          className="absolute right-1 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-md text-ink-3 hover:text-ink md:size-7"
        >
          <X size={15} />
        </button>
      ) : (
        <ChevronDown size={15} aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-3" />
      )}

      {open && (
        <div
          className="absolute left-0 top-full z-30 mt-1 w-full max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-rule bg-surface shadow-[0_10px_28px_-10px_rgba(23,32,27,0.3)] md:w-80"
          onMouseDown={(e) => e.preventDefault()}
        >
          <ul ref={listRef} id={listId} role="listbox" aria-label={label} className="max-h-[min(18rem,50vh)] overflow-y-auto py-1">
            {shown.map((o, i) => {
              const isSel = o.value === value;
              return (
                <li
                  key={o.value || "__all"}
                  id={`${id}-opt-${i}`}
                  data-index={i}
                  role="option"
                  aria-selected={isSel}
                  onMouseMove={() => active !== i && setActive(i)}
                  onClick={() => choose(o)}
                  className={`flex cursor-pointer items-center gap-2 px-3 py-2.5 text-[0.9375rem] md:py-1.5 md:text-[0.8125rem] ${i === active ? "bg-brand-soft" : ""}`}
                >
                  <Check size={14} aria-hidden className={`shrink-0 text-brand ${isSel ? "" : "invisible"}`} />
                  <span className={`min-w-0 flex-1 truncate ${o.value ? "text-ink" : "text-ink-2"} ${isSel ? "font-semibold" : ""}`}>
                    <Highlight text={o.label} words={words} />
                  </span>
                  {"hint" in o && o.hint && (
                    <span className="max-w-[45%] shrink-0 truncate text-xs text-ink-3">
                      <Highlight text={o.hint} words={words} />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {matches.length === 0 && <p className="px-3 py-3 text-sm text-ink-3">Nothing matches &ldquo;{query.trim()}&rdquo;.</p>}
          {matches.length > MAX_SHOWN && (
            <p className="border-t border-rule px-3 py-2 text-xs text-ink-3">
              Showing {MAX_SHOWN} of {matches.length.toLocaleString("en-LK")}. Keep typing to narrow it down.
            </p>
          )}
        </div>
      )}
      </div>
    </div>
  );
}
