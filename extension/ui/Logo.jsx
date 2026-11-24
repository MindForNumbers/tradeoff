/** TradeOff's mark (the same as the dashboard's logo and the extension icons). */
export default function Logo({ size = 'md' }) {
  const small = size === 'sm';
  return (
    <div className="flex items-center gap-2.5">
      <div
        className={`grid place-items-center bg-linear-to-br from-emerald-400 to-teal-600 shadow-lg shadow-emerald-500/20 ${
          small ? 'h-7 w-7 rounded-lg' : 'h-9 w-9 rounded-xl'
        }`}
      >
        <svg
          viewBox="0 0 24 24"
          className={`${small ? 'h-4 w-4' : 'h-5 w-5'} text-zinc-950`}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M4 17l5-5 4 4 7-8" />
          <path d="M15 8h5v5" />
        </svg>
      </div>
      <span className={`${small ? 'text-base' : 'text-lg'} font-semibold tracking-tight text-white`}>TradeOff</span>
    </div>
  );
}
