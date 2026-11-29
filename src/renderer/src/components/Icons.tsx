interface IconProps {
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}

function svg(path: string, size?: number, className?: string) {
  return function Icon({ size: s = 18, className: cls, style }: IconProps) {
    return (
      <svg
        width={s}
        height={s}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={cls}
        style={{ flexShrink: 0, ...style }}
      >
        <path d={path} />
      </svg>
    );
  };
}

export const IconMonitor = svg("M2 3h20v14H2zM8 21h8M12 17v4");
export const IconScan = svg("M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 12h10");
export const IconUserCog = svg("M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM19 8v6M22 11h-6");
export const IconSettings = svg("M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z");
export const IconKey = svg("M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4");
export const IconPlay = svg("m6 3 14 9-14 9V3z");
export const IconSquare = svg("M7 6h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z");
export const IconCopy = svg("M10 9h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1");
export const IconCheck = svg("M20 6 9 17l-5-5");
export const IconAlert = svg("M12 9v4M12 17h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z");
export const IconInfo = svg("M12 16v-4M12 8h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z");
export const IconX = svg("M18 6 6 18M6 6l12 12");
export const IconTrash = svg("M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6");
export const IconPackage = svg("M16.5 9.4 7.55 4.24M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16zM3.27 6.96 12 12.01l8.73-5.05M12 22.08V12");
export const IconDownload = svg("M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3");
export const IconRefresh = svg("M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M3 21v-5h5");
export const IconSync = svg("M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 0 1 11.3 5.7l-2.3 2.3a6 6 0 1 0-8.49-8.49L12 4z");
export const IconGlobe = svg("M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z");
export const IconUsers = svg("M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75");
export const IconTag = svg("M12 2H2v10l9.29 9.29c.94.94 2.48.94 3.42 0l6.58-6.58c.94-.94.94-2.48 0-3.42L12 2zM7 7h.01");
export const IconLaptop = svg("M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16");
export const IconActivity = svg("M22 12h-4l-3 9L9 3l-3 9H2");
export const IconClock = svg("M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2");
export const IconShield = svg("M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z");
export const IconServer = svg("M4 2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM2 14h20v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6zM6 6h.01M6 18h.01");
export const IconSearch = svg("M21 21l-4.35-4.35M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16z");
export const IconMenu = svg("M4 6h16M4 12h16M4 18h16");
export const IconSave = svg("M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2zM17 21v-8H7v8M7 3v5h8");
export const IconEraser = svg("m7 21-4-4 9.5-9.5 4 4L7 21zM11 7.5 14.5 4l4 4-3.5 3.5M7 21h14");
export const IconMail = svg("M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 7l-10 6L2 7");
export const IconPaperclip = svg("M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48");
export const IconTemplate = svg("M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5");
export const IconPlus = svg("M12 5v14M5 12h14");
export const IconChevronDown = svg("m6 9 6 6 6-6");
export const IconArrowLeft = svg("m12 19-7-7 7-7M19 12H5");
export const IconFolder = svg("M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z");
export const IconPower = svg("M18.36 6.64a9 9 0 1 1-12.73 0M12 2v10");

export const IconSun = svg("M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42");
export const IconMoon = svg("M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z");

export function IconSyncRotate({ size = 18, className, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="none"
      className={className}
      style={{ flexShrink: 0, ...style }}
    >
      <path d="M11.2 0L13.73 0.09L16.08 0.66L18.28 1.69L20.06 3L21.75 4.88L22.97 6.98L23.72 9.23L24 12L22.13 12L21.94 9.89L21.33 7.92L20.34 6.14L18.7 4.31L17.58 3.47L16.08 2.67L14.72 2.2L13.22 1.92L10.73 1.92L8.2 2.53L7.08 3.05L5.77 3.89L4.17 5.44L3 7.31L7.5 7.31L7.5 9.19L0 9.19L0 1.69L1.88 1.69L1.92 5.44L2.72 4.27L4.03 2.91L5.86 1.59L8.48 0.47L9.94 0.14L11.2 0.05Z" />
      <path d="M0 12L1.88 12L2.06 14.11L2.67 16.08L3.66 17.86L5.3 19.69L6.42 20.53L7.92 21.33L9.47 21.84L10.78 22.08L13.59 22.03L16.13 21.33L17.25 20.77L18.47 19.92L19.97 18.38L21 16.69L16.5 16.69L16.5 14.81L24 14.81L24 22.31L22.13 22.31L22.08 18.56L21 20.06L19.45 21.52L17.72 22.64L15.66 23.48L13.73 23.91L11.25 24L9.23 23.72L7.31 23.11L5.72 22.31L4.27 21.28L3 20.06L2.02 18.8L1.03 17.02L0.42 15.33L0.09 13.73L0 12.05Z" />
    </svg>
  );
}
