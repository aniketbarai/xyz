export default function Logo({ size = 34, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      role="img"
      aria-label="MyCloud logo"
      className={className}
    >
      <rect width="32" height="32" rx="7" fill="#111111" />
      <path
        d="M10.5 20.5a4.5 4.5 0 0 1 .42-8.98 6.5 6.5 0 0 1 12.6 1.6 3.75 3.75 0 0 1-.9 7.38H10.5Z"
        fill="#ffffff"
      />
    </svg>
  );
}
