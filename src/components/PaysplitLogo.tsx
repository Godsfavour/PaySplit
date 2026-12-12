interface PaysplitLogoProps {
  darkText?: boolean;
}

export function PaysplitLogo({ darkText = false }: PaysplitLogoProps) {
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <img
        src="/assets/aistudio/paysplit_icon_c7e426d8.png"
        alt="Paysplit icon"
        className="w-6 h-6 object-contain shrink-0"
      />
      <span
        className={`text-lg font-bold tracking-tight font-display ${
          darkText ? 'text-slate-900' : 'text-white'
        }`}
      >
        Paysplit
      </span>
    </span>
  );
}
