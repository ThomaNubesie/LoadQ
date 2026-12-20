// Descriptive pictures for the Uber-style client app (Thomas, 2026-12-20): minivan (nose toward the
// destination, orange stroke), house with an orange door (door-to-door), "P" lot sign (seat at a lot),
// parcel box, calendar (reserve). Transparent backgrounds — they sit on any theme.
import Svg, { Path, Rect, Circle, Ellipse } from "react-native-svg";

const O = "#FF8A1A", INK = "#15171C";

export function VanArt({ width = 120, height = 64, flip = false }: { width?: number; height?: number; flip?: boolean }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 120 64" style={flip ? { transform: [{ scaleX: -1 }] } : undefined}>
      <Ellipse cx={60} cy={58} rx={52} ry={4} fill="#000" opacity={0.08} />
      <Path d="M8 44 V30 C8 24 12 20 18 18 L44 10 C48 9 52 8 56 8 H86 C92 8 96 10 100 15 L110 28 C113 31 114 34 114 38 V44 C114 47 112 49 109 49 H12 C10 49 8 47 8 44Z" fill="#fff" stroke={O} strokeWidth={3} strokeLinejoin="round" />
      <Path d="M46 14 H62 V28 H30 Z" fill="#DCEAF5" stroke={O} strokeWidth={2} strokeLinejoin="round" />
      <Path d="M66 14 H84 V28 H66 Z" fill="#DCEAF5" stroke={O} strokeWidth={2} />
      <Path d="M88 14 C92 14 95 16 97 19 L104 28 H88 Z" fill="#DCEAF5" stroke={O} strokeWidth={2} strokeLinejoin="round" />
      <Path d="M64 30 V46" stroke={O} strokeWidth={2} />
      <Circle cx={30} cy={49} r={8} fill={INK} /><Circle cx={30} cy={49} r={3} fill="#C9CED6" />
      <Circle cx={92} cy={49} r={8} fill={INK} /><Circle cx={92} cy={49} r={3} fill="#C9CED6" />
      <Rect x={108} y={34} width={5} height={4} rx={1} fill="#FFD36A" />
    </Svg>
  );
}

export function HouseArt({ size = 40 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Path d="M10 30 L32 12 L54 30" fill="none" stroke={INK} strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" />
      <Rect x={16} y={28} width={32} height={24} rx={2} fill="#fff" stroke={INK} strokeWidth={3} />
      <Rect x={27} y={36} width={10} height={16} rx={1.5} fill={O} />
      <Circle cx={35} cy={44} r={1.2} fill="#fff" />
    </Svg>
  );
}

export function LotArt({ size = 40 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Rect x={8} y={10} width={48} height={44} rx={8} fill="#fff" stroke={INK} strokeWidth={3} />
      <Path d="M26 44 V20 H35 C40 20 43 23 43 27.5 C43 32 40 35 35 35 H26" fill="none" stroke={O} strokeWidth={4.5} strokeLinejoin="round" strokeLinecap="round" />
    </Svg>
  );
}

export function ParcelArt({ size = 40 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Path d="M32 8 L54 19 V45 L32 56 L10 45 V19 Z" fill="#F3D9B5" stroke={INK} strokeWidth={3} strokeLinejoin="round" />
      <Path d="M10 19 L32 30 L54 19 M32 30 V56" fill="none" stroke={INK} strokeWidth={3} strokeLinejoin="round" />
      <Path d="M21 13.5 L43 24.5 V32" fill="none" stroke={O} strokeWidth={3.5} strokeLinecap="round" />
    </Svg>
  );
}

export function CalendarArt({ size = 40 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Rect x={10} y={14} width={44} height={40} rx={6} fill="#fff" stroke={INK} strokeWidth={3} />
      <Rect x={10} y={14} width={44} height={11} rx={5} fill={O} />
      <Path d="M22 9 V18 M42 9 V18" stroke={INK} strokeWidth={3.5} strokeLinecap="round" />
      <Circle cx={23} cy={35} r={3} fill="#D5DAE1" /><Circle cx={32} cy={35} r={3} fill="#D5DAE1" /><Circle cx={41} cy={35} r={3} fill={INK} />
      <Circle cx={23} cy={45} r={3} fill="#D5DAE1" /><Circle cx={32} cy={45} r={3} fill="#D5DAE1" />
    </Svg>
  );
}

export function PeopleArt({ width = 34, height = 14 }: { width?: number; height?: number }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 40 20">
      <Circle cx={8} cy={6} r={4} fill={INK} /><Path d="M1 19 C1 13 15 13 15 19Z" fill={INK} />
      <Circle cx={20} cy={6} r={4} fill="#C9CED6" /><Path d="M13 19 C13 13 27 13 27 19Z" fill="#C9CED6" />
      <Circle cx={32} cy={6} r={4} fill="#C9CED6" /><Path d="M25 19 C25 13 39 13 39 19Z" fill="#C9CED6" />
    </Svg>
  );
}

export function EnvelopeArt({ size = 40 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Rect x={8} y={18} width={48} height={32} rx={4} fill="#fff" stroke={INK} strokeWidth={3} />
      <Path d="M8 21 L32 38 L56 21" fill="none" stroke={O} strokeWidth={3} strokeLinejoin="round" />
    </Svg>
  );
}

export function BigBoxArt({ size = 40 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Rect x={8} y={16} width={48} height={38} rx={3} fill="#E9C793" stroke={INK} strokeWidth={3} />
      <Path d="M8 26 H56 M27 16 V26 M37 16 V26" stroke={INK} strokeWidth={3} />
      <Rect x={27} y={16} width={10} height={10} fill={O} />
    </Svg>
  );
}

export function PersonArt({ size = 40 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Circle cx={32} cy={22} r={10} fill="#fff" stroke={INK} strokeWidth={3} />
      <Path d="M12 54 C12 40 52 40 52 54" fill={O} stroke={INK} strokeWidth={3} />
    </Svg>
  );
}
