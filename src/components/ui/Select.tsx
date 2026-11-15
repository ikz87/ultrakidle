import { useMemo, useRef, useState } from "react";
import {
  autoUpdate,
  flip,
  FloatingPortal,
  offset,
  shift,
  size,
  useClick,
  useDismiss,
  useFloating,
  useInteractions,
  useListNavigation,
  useRole,
  useTypeahead,
} from "@floating-ui/react";
import { AnimatePresence, motion } from "framer-motion";
import { useSettings } from "../../context/SettingsContext";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
}

interface SelectProps<T extends string> {
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  ariaLabel?: string;
  className?: string;
}

const triggerClip =
  "[clip-path:polygon(2px_0,calc(100%-2px)_0,100%_2px,100%_calc(100%-2px),calc(100%-2px)_100%,2px_100%,0_calc(100%-2px),0_2px)]";
const menuClip =
  "[clip-path:polygon(4px_0,calc(100%-4px)_0,100%_4px,100%_calc(100%-4px),calc(100%-4px)_100%,4px_100%,0_calc(100%-4px),0_4px)]";

export default function Select<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className = "",
}: SelectProps<T>) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const listRef = useRef<Array<HTMLElement | null>>([]);
  const valueRef = useRef<Array<string | null>>([]);
  const { settings } = useSettings();
  const fontClass =
    settings.fontFamily === "atkinson" ? "font-atkinson" : "font-vcr";

  const selectedIndex = useMemo(
    () => options.findIndex((option) => option.value === value),
    [options, value],
  );
  const selectedOption = options[selectedIndex];

  const {
    refs: { setReference, setFloating },
    floatingStyles,
    context,
  } = useFloating({
    open: isOpen,
    onOpenChange: (open) => {
      setIsOpen(open);
      if (!open) setActiveIndex(null);
    },
    placement: "bottom-start",
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(4),
      flip({ padding: 8 }),
      shift({ padding: 8 }),
      size({
        apply({ rects, elements }) {
          elements.floating.style.minWidth = `${rects.reference.width}px`;
        },
      }),
    ],
  });

  const click = useClick(context);
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: "listbox" });
  const listNavigation = useListNavigation(context, {
    listRef,
    activeIndex,
    onNavigate: setActiveIndex,
    selectedIndex: selectedIndex === -1 ? null : selectedIndex,
    loop: true,
  });
  const typeahead = useTypeahead(context, {
    listRef: valueRef,
    activeIndex,
    onMatch: (index) => {
      setIsOpen(true);
      setActiveIndex(index);
    },
  });

  const { getReferenceProps, getFloatingProps, getItemProps } = useInteractions(
    [click, dismiss, role, listNavigation, typeahead],
  );

  const choose = (index: number) => {
    const option = options[index];
    if (!option) return;
    onChange(option.value);
    setIsOpen(false);
  };

  return (
    <>
      <button
        ref={setReference}
        type="button"
        aria-label={ariaLabel}
        className={`group relative inline-flex items-center justify-center font-bold select-none uppercase tracking-tighter cursor-pointer bg-white p-[1px] transition-opacity duration-100 ${triggerClip} ${
          isOpen ? "" : "hover:opacity-50"
        } ${className}`}
        {...getReferenceProps()}
      >
        <span
          className={`flex w-full items-center justify-center gap-2 bg-black px-3 py-1 text-xs text-white ${triggerClip}`}
        >
          <span className="truncate">{selectedOption?.label ?? value}</span>
          <span
            className={`text-[7px] transition-transform duration-150 ${
              isOpen ? "rotate-180" : ""
            }`}
          >
            ▼
          </span>
        </span>
      </button>

      <FloatingPortal>
        <AnimatePresence>
          {isOpen && (
            <div
              ref={setFloating}
              style={floatingStyles}
              className={`${fontClass} z-[150]`}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.97, y: -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: -4 }}
                transition={{ duration: 0.12, ease: "easeOut" }}
                className={`p-[2px] bg-white ${menuClip}`}
                {...getFloatingProps()}
              >
                <div className={`bg-black p-1 ${menuClip}`}>
                  {options.map((option, index) => {
                    const isSelected = option.value === value;
                    const isActive = activeIndex === index;
                    return (
                      <button
                        key={option.value}
                        ref={(node) => {
                          listRef.current[index] = node;
                          valueRef.current[index] = option.label;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        tabIndex={isActive ? 0 : -1}
                        className={`flex w-full items-center gap-2 px-3 py-1 text-left text-xs font-bold uppercase tracking-tighter transition-colors duration-75 cursor-pointer ${
                          isActive
                            ? "bg-white text-black"
                            : "text-white/70 hover:bg-white hover:text-black"
                        }`}
                        {...getItemProps({
                          onClick: () => choose(index),
                        })}
                      >
                        <span className="w-2 shrink-0">
                          {isSelected ? ">" : ""}
                        </span>
                        <span className="truncate">{option.label}</span>
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </FloatingPortal>
    </>
  );
}
