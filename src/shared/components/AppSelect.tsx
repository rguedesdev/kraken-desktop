import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import styles from "./app-select.module.css";

export interface AppSelectOption {
  value: string;
  label: ReactNode;
  searchText?: string;
}

interface AppSelectProps {
  value: string;
  options: AppSelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  ariaInvalid?: boolean;
  placeholder?: string;
  disabled?: boolean;
  searchable?: boolean;
  className?: string;
}

export default function AppSelect({ value, options, onChange, ariaLabel, ariaInvalid, placeholder, disabled, searchable = false, className }: AppSelectProps) {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(() => Math.max(0, options.findIndex((option) => option.value === value)));
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : null;
  const normalizedQuery = searchQuery.trim().toLocaleLowerCase();
  const filteredOptions = normalizedQuery
    ? options.filter((option) => `${option.searchText ?? option.label} ${option.value}`.toLocaleLowerCase().includes(normalizedQuery))
    : options;

  useEffect(() => {
    if (!open) return;
    function closeOnOutsideClick(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [open]);

  function showMenu() {
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    setSearchQuery("");
    setOpen(true);
    if (searchable) requestAnimationFrame(() => searchRef.current?.focus());
  }

  function closeMenu() {
    setOpen(false);
    setSearchQuery("");
  }

  function selectOption(index: number) {
    const option = filteredOptions[index];
    if (!option) return;
    closeMenu();
    onChange(option.value);
  }

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) showMenu();
      else setActiveIndex((index) => Math.min(index + 1, filteredOptions.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) showMenu();
      else setActiveIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === "Home" && open) {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End" && open) {
      event.preventDefault();
      setActiveIndex(filteredOptions.length - 1);
    } else if ((event.key === "Enter" || event.key === " ") && open && !searchable) {
      event.preventDefault();
      selectOption(activeIndex);
    } else if ((event.key === "Enter" || event.key === " ") && !open) {
      event.preventDefault();
      showMenu();
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      closeMenu();
    }
  }

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => Math.min(index + 1, filteredOptions.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      selectOption(activeIndex);
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
    }
  }

  return <div className={`${styles.root} ${className ?? ""}`} ref={rootRef}>
    <button
      type="button"
      className={styles.trigger}
      role="combobox"
      aria-label={ariaLabel}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={listId}
      aria-activedescendant={open && filteredOptions[activeIndex] ? `${listId}-option-${activeIndex}` : undefined}
      aria-invalid={ariaInvalid}
      disabled={disabled}
      onClick={() => open ? closeMenu() : showMenu()}
      onKeyDown={onTriggerKeyDown}
    >
      <span className={!selectedOption ? styles.placeholder : undefined}>{selectedOption?.label ?? placeholder ?? "Selecione uma opção"}</span>
      <span className={`${styles.chevron} ${open ? styles.chevronOpen : ""}`} aria-hidden="true" />
    </button>
    {open && <div className={styles.listbox}>
      {searchable && <input
        ref={searchRef}
        className={styles.searchInput}
        type="text"
        role="searchbox"
        aria-label={`Buscar ${ariaLabel.toLocaleLowerCase()}`}
        placeholder={`Buscar ${ariaLabel.toLocaleLowerCase()}...`}
        value={searchQuery}
        onChange={(event) => { setSearchQuery(event.target.value); setActiveIndex(0); }}
        onKeyDown={onSearchKeyDown}
      />}
      <div id={listId} className={styles.options} role="listbox" aria-label={ariaLabel}>
        {filteredOptions.length ? filteredOptions.map((option, index) => <button
          id={`${listId}-option-${index}`}
          key={option.value}
          type="button"
          role="option"
          aria-selected={option.value === value}
          className={`${styles.option} ${index === activeIndex ? styles.activeOption : ""} ${option.value === value ? styles.selectedOption : ""}`}
          onMouseEnter={() => setActiveIndex(index)}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            selectOption(index);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              selectOption(index);
            }
          }}
        >{option.label}</button>) : <p className={styles.empty}>Nenhum país encontrado.</p>}
      </div>
    </div>}
  </div>;
}
