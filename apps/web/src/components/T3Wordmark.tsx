import type { SVGProps } from "react";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="29 33 54 42" xmlns="http://www.w3.org/2000/svg">
      <path
        fill="var(--color-teal-500)"
        d="M29 33H57Q70 33 70 46Q70 54 63 58L56 51Q60 50 60 46Q60 43 56 43H29Z M75 34L83 42L75 50Z"
      />
      <path fill="currentColor" d="M37 49H49L75 75H61L47 61V75H37Z" />
    </svg>
  );
}
