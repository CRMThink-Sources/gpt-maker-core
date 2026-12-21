import type { SVGProps } from 'react';

/** Ícones de traço (24x24), no estilo dos Heroicons outline. */
function Icon({ d, ...props }: SVGProps<SVGSVGElement> & { d: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="size-5"
      {...props}
    >
      <path d={d} />
    </svg>
  );
}

type P = SVGProps<SVGSVGElement>;

export const BotIcon = (p: P) => (
  <Icon
    {...p}
    d="M12 3v3m-5 3h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Zm2 5h.01M15 14h.01M9.5 17.5h5M3 13v2m18-2v2"
  />
);
export const UsersIcon = (p: P) => (
  <Icon
    {...p}
    d="M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1m17 0v-1a4 4 0 0 0-3-3.87M15 4.13a4 4 0 0 1 0 7.75M13.5 7.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z"
  />
);
export const BookIcon = (p: P) => (
  <Icon
    {...p}
    d="M12 6.5C10.5 5.3 8.5 4.5 6 4.5c-1 0-2 .1-3 .4v13c1-.3 2-.4 3-.4 2.5 0 4.5.8 6 2m0-13c1.5-1.2 3.5-2 6-2 1 0 2 .1 3 .4v13c-1-.3-2-.4-3-.4-2.5 0-4.5.8-6 2m0-13v13"
  />
);
export const BellIcon = (p: P) => (
  <Icon
    {...p}
    d="M15 17h5l-1.4-1.4A2 2 0 0 1 18 14.2V11a6 6 0 0 0-4-5.66V5a2 2 0 1 0-4 0v.34A6 6 0 0 0 6 11v3.2a2 2 0 0 1-.6 1.4L4 17h5m6 0v1a3 3 0 1 1-6 0v-1m6 0H9"
  />
);
export const HelpIcon = (p: P) => (
  <Icon
    {...p}
    d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-2.5-11.5a2.5 2.5 0 1 1 3.6 2.25c-.7.35-1.1.85-1.1 1.75M12 16.5h.01"
  />
);
export const BoltIcon = (p: P) => <Icon {...p} d="M13 3 4 14h7l-1 7 9-11h-7l1-7Z" />;
export const WalletIcon = (p: P) => (
  <Icon
    {...p}
    d="M20 7V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-1m1-9h-5a2.5 2.5 0 0 0 0 5h5V8Z"
  />
);
export const PlusIcon = (p: P) => <Icon {...p} d="M12 5v14m-7-7h14" />;
export const PencilIcon = (p: P) => (
  <Icon {...p} d="M16.86 3.49a2.1 2.1 0 0 1 2.97 2.97L7.5 18.79 3 20l1.21-4.5L16.86 3.49Z" />
);
export const MenuIcon = (p: P) => <Icon {...p} d="M4 6h16M4 12h16M4 18h16" />;
export const CloseIcon = (p: P) => <Icon {...p} d="M6 6l12 12M18 6 6 18" />;
export const ArrowLeftIcon = (p: P) => <Icon {...p} d="M19 12H5m6-6-6 6 6 6" />;
export const ExternalLinkIcon = (p: P) => (
  <Icon {...p} d="M14 4h6v6m0-6-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
);
export const AlertIcon = (p: P) => (
  <Icon
    {...p}
    d="M12 9v4m0 4h.01M10.3 3.9 2.5 17.5A2 2 0 0 0 4.2 20.5h15.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"
  />
);
export const CheckIcon = (p: P) => <Icon {...p} d="M5 12.5 10 17 19 7" />;
export const TextIcon = (p: P) => <Icon {...p} d="M4 6h16M4 10h16M4 14h10M4 18h7" />;
export const GlobeIcon = (p: P) => (
  <Icon
    {...p}
    d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0 0c2.5-2.5 3.5-5.5 3.5-9S14.5 5.5 12 3m0 18c-2.5-2.5-3.5-5.5-3.5-9S9.5 5.5 12 3M3.5 9h17m-17 6h17"
  />
);
export const VideoIcon = (p: P) => (
  <Icon
    {...p}
    d="M15 10.5 20 7v10l-5-3.5M5 6h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"
  />
);
export const FileIcon = (p: P) => (
  <Icon
    {...p}
    d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5M9 13h6m-6 4h4"
  />
);
export const UploadIcon = (p: P) => (
  <Icon {...p} d="M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
);
export const DownloadIcon = (p: P) => (
  <Icon {...p} d="M12 4v12m0 0-4-4m4 4 4-4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
);
export const UserIcon = (p: P) => (
  <Icon {...p} d="M16 7.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4.5 20a7.5 7.5 0 0 1 15 0" />
);
export const BuildingIcon = (p: P) => (
  <Icon
    {...p}
    d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16m0-10h2a2 2 0 0 1 2 2v8M3 21h18M8 7h4m-4 4h4m-4 4h4"
  />
);
export const SparkIcon = (p: P) => (
  <Icon
    {...p}
    d="M12 3v3m0 12v3M3 12h3m12 0h3M12 8l1.2 2.8L16 12l-2.8 1.2L12 16l-1.2-2.8L8 12l2.8-1.2Z"
  />
);
export const DatabaseIcon = (p: P) => (
  <Icon
    {...p}
    d="M4 6c0-1.66 3.58-3 8-3s8 1.34 8 3-3.58 3-8 3-8-1.34-8-3Zm0 0v6c0 1.66 3.58 3 8 3s8-1.34 8-3V6M4 12v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6"
  />
);
export const RefreshIcon = (p: P) => (
  <Icon {...p} d="M20 11a8 8 0 0 0-14.9-3.9M4 4v4h4m-4 5a8 8 0 0 0 14.9 3.9M20 20v-4h-4" />
);
export const TrashIcon = (p: P) => (
  <Icon {...p} d="M4 7h16M10 11v6m4-6v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
);
export const SendIcon = (p: P) => <Icon {...p} d="M5 12 3 4l18 8-18 8 2-8Zm0 0h7" />;
export const ChatIcon = (p: P) => (
  <Icon {...p} d="M8 10h8m-8 4h5m-8 6 1.5-3.5A8 8 0 1 1 9 19.6L5 20Z" />
);
export const ChevronRightIcon = (p: P) => <Icon {...p} d="m9 5 7 7-7 7" />;
export const ChevronDownIcon = (p: P) => <Icon {...p} d="m5 9 7 7 7-7" />;
export const ArrowUpIcon = (p: P) => <Icon {...p} d="M12 19V5m-6 6 6-6 6 6" />;
export const ArrowDownIcon = (p: P) => <Icon {...p} d="M12 5v14m6-6-6 6-6-6" />;
export const DotsIcon = (p: P) => <Icon {...p} d="M6 12h.01M12 12h.01M18 12h.01" strokeWidth={3} />;
export const UndoIcon = (p: P) => <Icon {...p} d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" />;
export const RedoIcon = (p: P) => <Icon {...p} d="m15 14 5-5-5-5m5 5H9a5 5 0 0 0 0 10h3" />;
export const FlaskIcon = (p: P) => (
  <Icon
    {...p}
    d="M9 3h6m-5 0v6L4.5 18.5A1.6 1.6 0 0 0 5.9 21h12.2a1.6 1.6 0 0 0 1.4-2.5L14 9V3M7 15h10"
  />
);
export const CodeIcon = (p: P) => <Icon {...p} d="m8 8-4 4 4 4m8-8 4 4-4 4m-6 3 4-14" />;
export const ListIcon = (p: P) => (
  <Icon {...p} d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" strokeWidth={2} />
);
export const SlidersIcon = (p: P) => (
  <Icon {...p} d="M4 6h9m4 0h3M4 12h3m4 0h9M4 18h11m4 0h1M15 4v4M9 10v4m8 2v4" />
);
export const HistoryIcon = (p: P) => (
  <Icon {...p} d="M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l3 2" />
);
export const LayersIcon = (p: P) => (
  <Icon {...p} d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5" />
);
export const SearchIcon = (p: P) => (
  <Icon {...p} d="m20 20-4.2-4.2M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0Z" />
);
export const HashIcon = (p: P) => <Icon {...p} d="M5 9h14M5 15h14M10 3 8 21m8-18-2 18" />;
export const LinkIcon = (p: P) => (
  <Icon
    {...p}
    d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"
  />
);
export const CircleDotIcon = (p: P) => (
  <Icon {...p} d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-6a3 3 0 1 0 0-6 3 3 0 0 1 0 6Z" />
);
export const CheckSquareIcon = (p: P) => (
  <Icon {...p} d="m9 11.5 2.5 2.5L20 5.5M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9" />
);
export const FunnelIcon = (p: P) => <Icon {...p} d="M3 4h18l-7 8.5V19l-4 2v-8.5L3 4Z" />;
export const EyeIcon = (p: P) => (
  <Icon
    {...p}
    d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Zm9.5 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"
  />
);
export const SaveIcon = (p: P) => (
  <Icon
    {...p}
    d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm2 0v5h8V3M7 21v-7h10v7"
  />
);
export const RocketIcon = (p: P) => (
  <Icon
    {...p}
    d="M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2m6-11a2 2 0 1 0 0 .01M9 12l3 3m-5 0 2.5-6.5C11.5 4 15 2.5 21 3c.5 6-1 9.5-5.5 11.5L9 17l-2-2Z"
  />
);
export const HomeIcon = (p: P) => (
  <Icon {...p} d="M3 10.5 12 3l9 7.5M5 9v10a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9" />
);
export const ChartIcon = (p: P) => <Icon {...p} d="M4 20V10m6 10V4m6 16v-7m4 7H3" />;
export const LogoutIcon = (p: P) => (
  <Icon {...p} d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5m5 5H3" />
);
export const ShieldIcon = (p: P) => (
  <Icon {...p} d="M12 3 4.5 6v5.5c0 4.6 3.2 8.3 7.5 9.5 4.3-1.2 7.5-4.9 7.5-9.5V6L12 3Z" />
);

export const ClockIcon = (p: P) => (
  <Icon {...p} d="M12 6v6l4 2m5-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
);
export const QuestionIcon = (p: P) => (
  <Icon
    {...p}
    d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.5-3 4m.1 3h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"
  />
);
