import React from 'react';
import { CategoryId } from '../types/wardrobe';

interface IconProps {
  className?: string;
}

export function SneakerIcon({ className = 'w-5 h-5' }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M3 16.5V11a1 1 0 0 1 1.4-.92c1.6.72 3.1.92 4.6-.08l1.2-2.2a1 1 0 0 1 1.56-.24l2.74 2.74c1.3 1.3 2.9 1.7 4.7 1.9A2.3 2.3 0 0 1 21 14.48V16.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16.5Z" />
      <path d="M3 15.2h18" />
      <path d="M11.2 10.6l1.3-1.1" />
      <path d="M13.3 12.1l1.2-1" />
    </svg>
  );
}

export function ShirtIcon({ className = 'w-5 h-5' }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M9 3.5h6l1.5 2.5L21 8.5l-2.2 4.2-2.3-1.1V20a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-8.4l-2.3 1.1L3 8.5 7.5 6 9 3.5Z" />
      <path d="M9 3.5 12 7.5 15 3.5" />
      <path d="M12 7.5V21" />
    </svg>
  );
}

export function TShirtIcon({ className = 'w-5 h-5' }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M8.5 4.2a3.5 3.5 0 0 0 7 0L21 7.2l-2.1 4.4-2.4-1.2V20a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-9.6l-2.4 1.2L3 7.2l5.5-3Z" />
    </svg>
  );
}

export function PantsIcon({ className = 'w-5 h-5' }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M6.5 3.5h11l1.2 16.5a1 1 0 0 1-1 1h-3.6a1 1 0 0 1-1-.9L12 11.2l-1.1 8.9a1 1 0 0 1-1 .9H6.3a1 1 0 0 1-1-1L6.5 3.5Z" />
      <path d="M6.3 7.2h11.4" />
    </svg>
  );
}

export function JacketIcon({ className = 'w-5 h-5' }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M8.5 3.5h7l5.5 4.2-1.8 11.8a1 1 0 0 1-1 .85h-2.1l-.4-7.85V20a1 1 0 0 1-1 1H9.3a1 1 0 0 1-1-1v-7.5l-.4 7.85H5.8a1 1 0 0 1-1-.85L3 7.7l5.5-4.2Z" />
      <path d="M8.5 3.5 12 8.5l3.5-5" />
      <path d="M12 8.5V21" />
    </svg>
  );
}

export function HangerHubIcon({ className = 'w-6 h-6' }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 7.5a2 2 0 1 0-2-2" />
      <path d="M12 7.5v1.6" />
      <path d="M12 9.1 3.6 15.2a1.7 1.7 0 0 0 1 3.05h14.8a1.7 1.7 0 0 0 1-3.05L12 9.1Z" />
    </svg>
  );
}

export function CategoryIcon({
  category,
  className = 'w-5 h-5',
}: {
  category: CategoryId;
  className?: string;
}) {
  switch (category) {
    case 'shoes':
      return <SneakerIcon className={className} />;
    case 'shirts':
      return <ShirtIcon className={className} />;
    case 'tshirts':
      return <TShirtIcon className={className} />;
    case 'pants':
      return <PantsIcon className={className} />;
    case 'jackets':
      return <JacketIcon className={className} />;
  }
}
