import { type RefObject, useEffect, useRef } from "react";

export interface Item {
  name: string;
  does: string;
  act: () => void;
}

interface Props {
  /** The buttons that open it, one at a time. */
  list: RefObject<HTMLElement | null>;
  /** An object, so that choosing the same one again opens the menu again. */
  open: Opened | null;
  onClose: () => void;
  /** Too late to do anything, or the next failure is about to start. */
  shut: boolean;
  title: string;
  /** Why something is missing from the list, if it is. */
  note?: string | null;
  items: readonly Item[];
  /** Set apart, with a title of its own. */
  more?: { title: string; note: string | null; items: readonly Item[] };
}

export interface Opened {
  button: number;
}

/** What can be done to something in the diagram, right beside it. */
export function Menu(props: Props) {
  const { list, open, onClose, shut, title, note, items, more } = props;
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = menu.current;
    const button = list.current?.children[open?.button ?? -1];
    if (!box || !button) return;
    box.showPopover();
    const { left, top, height } = button.getBoundingClientRect();
    const beside = left - box.offsetWidth - 8;
    const middle = top + height / 2 - box.offsetHeight / 2;
    const most = window.innerHeight - box.offsetHeight - 8;
    box.style.left = `${Math.max(8, beside)}px`;
    box.style.top = `${Math.max(8, Math.min(most, middle))}px`;
    (box.querySelector("button") ?? box).focus();
  }, [open, list]);

  useEffect(() => {
    if (shut) menu.current?.hidePopover();
  }, [shut]);

  const button = ({ name, does, act }: Item) => (
    <button
      key={name}
      type="button"
      onClick={() => {
        menu.current?.hidePopover();
        act();
      }}
    >
      <b>{name}</b>
      <span className="quiet">{does}</span>
    </button>
  );
  return (
    <div
      ref={menu}
      popover="auto"
      tabIndex={-1}
      className="help deeds"
      onToggle={({ currentTarget }) => {
        // This comes late, when the menu can already be open again.
        if (!currentTarget.matches(":popover-open")) onClose();
      }}
    >
      {open && (
        <>
          <p className="quiet">{title}</p>
          {note && <p>{note}</p>}
          {items.map(button)}
          {more && (more.items.length > 0 || more.note) && (
            <>
              <p className="quiet more">{more.title}</p>
              {more.note && <p>{more.note}</p>}
              {more.items.map(button)}
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Said instead of offering more than a link has room for. */
export const fullNote = (most: number): string =>
  `One run can have ${most} things done by hand, and this one does.`;
