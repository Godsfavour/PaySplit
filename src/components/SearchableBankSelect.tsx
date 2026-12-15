import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { NIGERIAN_BANKS } from '../domain/types.ts';

interface SearchableBankSelectProps {
  id: string;
  value: string;
  onChange: (bankCode: string) => void;
  placeholder?: string;
  inputClassName?: string;
}

export const SearchableBankSelect: React.FC<SearchableBankSelectProps> = ({
  id,
  value,
  onChange,
  placeholder = 'Search bank (e.g. Moniepoint, PalmPay, GTBank)...',
  inputClassName = 'w-full pl-9 pr-9 py-2.5 text-sm border border-slate-200 rounded-xl bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#33A7F5]',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIndex, setHighlightIndex] = useState(0);

  const selectedBank = useMemo(
    () => NIGERIAN_BANKS.find((bank) => bank.code === value) ?? null,
    [value],
  );

  const filteredBanks = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return NIGERIAN_BANKS;
    return NIGERIAN_BANKS.filter(
      (bank) => bank.name.toLowerCase().includes(q) || bank.code.toLowerCase().includes(q),
    );
  }, [query]);

  useEffect(() => {
    setHighlightIndex(0);
  }, [query, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isOpen]);

  const selectBank = (bankCode: string) => {
    onChange(bankCode);
    setQuery('');
    setIsOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        e.preventDefault();
        setIsOpen(true);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIndex((prev) =>
        filteredBanks.length === 0 ? 0 : Math.min(prev + 1, filteredBanks.length - 1),
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex((prev) => Math.max(prev - 1, 0));
    } else if (e.key === 'Enter') {
      if (filteredBanks.length > 0) {
        e.preventDefault();
        const chosen = filteredBanks[highlightIndex] ?? filteredBanks[0];
        if (chosen) selectBank(chosen.code);
      }
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      setIsOpen(false);
      setQuery('');
      inputRef.current?.blur();
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-autocomplete="list"
          aria-controls={`${id}-listbox`}
          autoComplete="off"
          value={isOpen ? query : (selectedBank?.name ?? '')}
          placeholder={isOpen ? (selectedBank?.name ? `Current: ${selectedBank.name} — type to search...` : placeholder) : placeholder}
          onFocus={() => {
            setQuery('');
            setIsOpen(true);
          }}
          onClick={() => {
            if (!isOpen) {
              setQuery('');
              setIsOpen(true);
            }
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onKeyDown={handleKeyDown}
          className={inputClassName}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label="Toggle bank list"
          onMouseDown={(e) => {
            e.preventDefault();
            if (isOpen) {
              setIsOpen(false);
              setQuery('');
            } else {
              setQuery('');
              setIsOpen(true);
              inputRef.current?.focus();
            }
          }}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
        >
          <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {isOpen && (
        <ul
          id={`${id}-listbox`}
          role="listbox"
          className="absolute z-50 mt-1 w-full max-h-52 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
        >
          {filteredBanks.length === 0 ? (
            <li className="px-3.5 py-2.5 text-xs text-slate-500">
              No matching banks found.
            </li>
          ) : (
            filteredBanks.map((bank, index) => {
              const isSelected = bank.code === value;
              const isHighlighted = index === highlightIndex;
              return (
                <li
                  key={bank.code}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlightIndex(index)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectBank(bank.code);
                  }}
                  className={`flex items-center justify-between gap-2 px-3.5 py-2 text-sm cursor-pointer transition-colors ${
                    isHighlighted
                      ? 'bg-[#F0F8FF] text-slate-900'
                      : isSelected
                        ? 'bg-slate-50 text-slate-900 font-medium'
                        : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="truncate">{bank.name}</span>
                  {isSelected && <Check className="w-4 h-4 text-[#33A7F5] shrink-0" />}
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
};
