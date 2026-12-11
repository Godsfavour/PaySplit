interface PaysplitLogoProps {
  darkText?: boolean;
}

export function PaysplitLogo({ darkText = false }: PaysplitLogoProps) {
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="11" fill="#38A5F4" />
        <path
          d="M6.5 17.5L17.5 6.5"
          stroke={darkText ? '#FFFFFF' : '#050A0F'}
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <circle cx="9" cy="9" r="1.4" fill={darkText ? '#FFFFFF' : '#050A0F'} />
        <circle cx="15" cy="15" r="1.4" fill={darkText ? '#FFFFFF' : '#050A0F'} />
      </svg>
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
