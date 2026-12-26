import type { SVGProps } from "react";

interface FocusModeIconProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  size?: number;
}

export const FocusModeIcon = ({ size = 20, ...props }: FocusModeIconProps) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
    {...props}
  >
    <path d="M6.9 8.8V8.5a5.1 5.1 0 0 1 10.2 0v.3" />
    <circle cx="12" cy="9" r="2.5" />
    <rect x="5.9" y="8.6" width="2" height="4.2" rx="1" fill="currentColor" stroke="none" />
    <rect x="16.1" y="8.6" width="2" height="4.2" rx="1" fill="currentColor" stroke="none" />
    <path d="M10 11.3c-1.3.3-2.2 1.2-2.5 2.3" />
    <path d="M14 11.3c1.3.3 2.2 1.2 2.5 2.3" />
    <path d="M6.8 13.6h10.4a1 1 0 0 1 1 1v3.8H5.8v-3.8a1 1 0 0 1 1-1Z" />
    <path d="M5.8 18.4 4.4 20.5h15.2l-1.4-2.1" />
  </svg>
);
