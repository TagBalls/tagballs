/* Line icons for the editor's tool rail, 24×24, drawn with currentColor (same style as ui/icons.tsx). */
type P = { size?: number };

function Svg({ size = 20, children }: P & { children: React.ReactNode }) {
  return (
    <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

export const IPointer = (p: P) => <Svg {...p}><path d="M5.5 3.5 18 11l-5.6 1.4L9.5 18z" /><path d="m12.6 12.6 4.4 6" /></Svg>;
export const IPaint = (p: P) => <Svg {...p}><path d="M14 4l6 6-8.5 8.5-6-6z" /><path d="M5.5 12.5 3 21l8.5-2.5" /></Svg>;
export const ILine = (p: P) => <Svg {...p}><path d="M5 19 19 5" /><circle cx="5" cy="19" r="1.6" fill="currentColor" /><circle cx="19" cy="5" r="1.6" fill="currentColor" /></Svg>;
/* Box paints a filled box, Outline only its border */
export const IBox = (p: P) => <Svg {...p}><rect x="4.5" y="6" width="15" height="12" rx="1.5" fill="currentColor" fillOpacity={0.35} /></Svg>;
export const IOutline = (p: P) => <Svg {...p}><rect x="4.5" y="6" width="15" height="12" rx="1.5" /><rect x="8.5" y="10" width="7" height="4" rx=".5" strokeDasharray="1.5 2" strokeWidth={1.4} /></Svg>;
export const IFill = (p: P) => <Svg {...p}><path d="m5 11 6-6 7 7-6 6a1.4 1.4 0 0 1-2 0l-5-5a1.4 1.4 0 0 1 0-2z" /><path d="M5 12h13" /><path d="M20 15s1.5 2 1.5 3a1.5 1.5 0 0 1-3 0c0-1 1.5-3 1.5-3z" fill="currentColor" /></Svg>;
export const IPick = (p: P) => <Svg {...p}><path d="m14.5 6.5 3 3" /><path d="M16 4.5a2.1 2.1 0 0 1 3 3l-1.5 1.5-3-3z" /><path d="M14.5 6.5 5.5 15.5 4.5 19.5l4-1 9-9" /></Svg>;
export const ILink = (p: P) => <Svg {...p}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></Svg>;
export const IEraser = (p: P) => <Svg {...p}><path d="m7.5 19.5-3.6-3.6a1.8 1.8 0 0 1 0-2.5l8.7-8.7a1.8 1.8 0 0 1 2.5 0l4.7 4.7a1.8 1.8 0 0 1 0 2.5l-7.6 7.6" /><path d="M7.5 19.5h12M9 10.5l5.5 5.5" /></Svg>;
export const ISign = (p: P) => <Svg {...p}><rect x="3.5" y="4" width="17" height="10" rx="2" /><path d="M12 14v6M8 20h8M7.5 8h9M7.5 11h5" /></Svg>;
export const IUndo = (p: P) => <Svg {...p}><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></Svg>;
export const IRedo = (p: P) => <Svg {...p}><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></Svg>;
export const IZoomIn = (p: P) => <Svg {...p}><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2M8.5 11h5M11 8.5v5" /></Svg>;
export const IFit = (p: P) => <Svg {...p}><path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" /><rect x="8.5" y="8.5" width="7" height="7" rx="1" /></Svg>;
export const IGrid = (p: P) => <Svg {...p}><path d="M4 9h16M4 15h16M9 4v16M15 4v16" /><rect x="4" y="4" width="16" height="16" rx="1.5" /></Svg>;
export const IKeys = (p: P) => <Svg {...p}><rect x="2.5" y="6.5" width="19" height="11" rx="2.5" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8" /></Svg>;
export const IMirror = (p: P) => <Svg {...p}><path d="M12 3v18" strokeDasharray="2 2.5" /><path d="M9 7 4 17h5zM15 7l5 10h-5z" /></Svg>;
export const IRotate = (p: P) => <Svg {...p}><path d="M12 3v18" strokeDasharray="2 2.5" /><path d="M9 7 4 17h5zM15 17l5-10h-5z" /></Svg>;
export const INoSym = (p: P) => <Svg {...p}><path d="M9 7 4 17h5z" /><path d="M14 12h6" strokeDasharray="1.5 2.5" /></Svg>;
export const IShare = (p: P) => <Svg {...p}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></Svg>;
export const IRemix = (p: P) => <Svg {...p}><path d="M4 7h3.5c4 0 5 10 9 10H20" /><path d="M4 17h3.5c1.5 0 2.5-1.4 3.3-3M14 9.6c.7-1.5 1.6-2.6 2.5-2.6H20" /><path d="m18 5 2 2-2 2M18 15l2 2-2 2" /></Svg>;
export const IFolder = (p: P) => <Svg {...p}><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" /></Svg>;
export const ICloud = (p: P) => <Svg {...p}><path d="M7 18a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.5A3.8 3.8 0 0 1 17.5 18z" /></Svg>;
export const ICheck = (p: P) => <Svg {...p}><path d="m5 12.5 4.5 4.5L19 7.5" /></Svg>;
export const IClock = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></Svg>;
export const ISelectAll = (p: P) => <Svg {...p}><path d="M4 7V5a1 1 0 0 1 1-1h2M10 4h4M17 4h2a1 1 0 0 1 1 1v2M20 10v4M20 17v2a1 1 0 0 1-1 1h-2M14 20h-4M7 20H5a1 1 0 0 1-1-1v-2M4 14v-4" /><rect x="8" y="8" width="8" height="8" rx="1" /></Svg>;
export const IKeep = (p: P) => <Svg {...p}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></Svg>;
export const IAlert = (p: P) => <Svg {...p}><path d="M12 4 2.8 19.5h18.4z" /><path d="M12 10v4.5M12 17.2h.01" /></Svg>;
export const IClose = (p: P) => <Svg {...p}><path d="M6 6l12 12M18 6 6 18" /></Svg>;
/* the side panel's Check and Scripts tabs: a ticked circle, and braces */
export const ICheckCircle = (p: P) => <Svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="m8.3 12.2 2.6 2.6 4.9-5.1" /></Svg>;
export const ICode = (p: P) => <Svg {...p}><path d="M9 4.5c-1.8 0-2.5.8-2.5 2.4v2.4c0 1.4-.7 2.2-2 2.7 1.3.5 2 1.3 2 2.7v2.4c0 1.6.7 2.4 2.5 2.4M15 4.5c1.8 0 2.5.8 2.5 2.4v2.4c0 1.4.7 2.2 2 2.7-1.3.5-2 1.3-2 2.7v2.4c0 1.6-.7 2.4-2.5 2.4" /></Svg>;
export const IStamp = (p: P) => <Svg {...p}><path d="M9.5 4h5l-1 7h-3z" /><path d="M5 14a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v2H5zM5 19.5h14" /></Svg>;
export const ITurnR = (p: P) => <Svg {...p}><path d="M19 12a7 7 0 1 1-2.05-4.95" /><path d="M19 4v4.5h-4.5" /></Svg>;
/* turn each in place: a tile turning on its own spot */
export const ITurnEach = (p: P) => <Svg {...p}><rect x="9" y="9" width="6" height="6" rx="1" /><path d="M19 12a7 7 0 1 1-2.05-4.95" /><path d="M19 4v4.5h-4.5" /></Svg>;
export const ITurnL = (p: P) => <Svg {...p}><path d="M5 12a7 7 0 1 0 2.05-4.95" /><path d="M5 4v4.5h4.5" /></Svg>;
export const IFlipH = (p: P) => <Svg {...p}><path d="M12 3v18" strokeDasharray="2 2.5" /><path d="M9 7 4 17h5zM15 7v10h5z" /></Svg>;
export const IFlipV = (p: P) => <Svg {...p}><path d="M3 12h18" strokeDasharray="2 2.5" /><path d="M7 9 17 4v5zM7 15h10v5z" /></Svg>;
export const ITour = (p: P) => <Svg {...p}><path d="M2.5 9.5 12 5l9.5 4.5L12 14z" /><path d="M6.5 11.5v4c0 1.4 2.5 2.8 5.5 2.8s5.5-1.4 5.5-2.8v-4" /><path d="M21.5 9.5v5" /></Svg>;
export const ISave = (p: P) => <Svg {...p}><path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" /><path d="M8 4v5h7V4M8 20v-6h8v6" /></Svg>;
export const IMore = (p: P) => <Svg {...p}><circle cx="5.5" cy="12" r="1.3" fill="currentColor" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /><circle cx="18.5" cy="12" r="1.3" fill="currentColor" /></Svg>;
/* focus mode: the header folds up (up) or comes back (down) */
export const IHeaderUp = (p: P) => <Svg {...p}><path d="M4 5h16" /><path d="m7 15 5-5 5 5" /></Svg>;
export const IHeaderDown = (p: P) => <Svg {...p}><path d="M4 5h16" /><path d="m7 11 5 5 5-5" /></Svg>;
/* the right panel: open (column filled) or folded */
export const IPanelOn = (p: P) => <Svg {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /><path d="M17.5 8v.01M17.5 11v.01" /></Svg>;
export const IPanelOff = (p: P) => <Svg {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /><path d="m11 9-3 3 3 3" /></Svg>;
