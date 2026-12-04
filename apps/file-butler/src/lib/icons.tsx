/* The suite's icon family: Phosphor (ADR-0015). Components import icons from here, never from a
   package, so the family can change in one place. Names keep the vocabulary the views already use.
   `weight` follows one rule: regular when idle, duotone when active, bold for tiny glyphs inside
   filled dots (where Lucide used a heavy stroke). */
import { forwardRef, type ComponentType, type CSSProperties } from 'react';
import * as P from '@phosphor-icons/react';

export type IconWeight = 'thin' | 'light' | 'regular' | 'bold' | 'fill' | 'duotone';
export interface IconProps {
  size?: number | string;
  weight?: IconWeight;
  /** Kept for call sites written against stroke icons: 3 or more maps to bold. */
  strokeWidth?: number;
  className?: string;
  style?: CSSProperties;
  color?: string;
  'aria-hidden'?: boolean | 'true' | 'false';
  'aria-label'?: string;
}
export type Icon = ComponentType<IconProps>;

function mk(Base: P.Icon, name: string): Icon {
  const C = forwardRef<SVGSVGElement, IconProps>(({ strokeWidth, weight, ...rest }, ref) => (
    <Base ref={ref} weight={weight ?? (strokeWidth && strokeWidth >= 3 ? 'bold' : 'regular')} {...rest} />
  ));
  C.displayName = name;
  return C as unknown as Icon;
}

export const Activity = mk(P.Pulse, 'Activity');
export const AlertTriangle = mk(P.Warning, 'AlertTriangle');
export const TriangleAlert = AlertTriangle;
export const ArrowRight = mk(P.ArrowRight, 'ArrowRight');
export const Atom = mk(P.Atom, 'Atom');
export const BookOpen = mk(P.BookOpen, 'BookOpen');
export const Check = mk(P.Check, 'Check');
export const ChevronDown = mk(P.CaretDown, 'ChevronDown');
export const ChevronRight = mk(P.CaretRight, 'ChevronRight');
export const CircleAlert = mk(P.WarningCircle, 'CircleAlert');
export const CircleCheck = mk(P.CheckCircle, 'CircleCheck');
export const Clock = mk(P.Clock, 'Clock');
export const Cloud = mk(P.Cloud, 'Cloud');
export const CloudOff = mk(P.CloudSlash, 'CloudOff');
export const CloudUpload = mk(P.CloudArrowUp, 'CloudUpload');
export const Copy = mk(P.Copy, 'Copy');
export const Download = mk(P.DownloadSimple, 'Download');
export const UpdateIcon = mk(P.ArrowCircleUp, 'UpdateIcon');
export const ExternalLink = mk(P.ArrowSquareOut, 'ExternalLink');
export const EyeOff = mk(P.EyeSlash, 'EyeOff');
export const File = mk(P.File, 'File');
export const FileArchive = mk(P.FileZip, 'FileArchive');
export const FileImage = mk(P.FileImage, 'FileImage');
export const FileStack = mk(P.Files, 'FileStack');
export const FileText = mk(P.FileText, 'FileText');
export const FlaskConical = mk(P.Flask, 'FlaskConical');
export const Folder = mk(P.Folder, 'Folder');
export const FolderInput = mk(P.FolderSimplePlus, 'FolderInput');
export const FolderOpen = mk(P.FolderOpen, 'FolderOpen');
export const FolderPlus = mk(P.FolderPlus, 'FolderPlus');
export const FolderSearch = mk(P.Binoculars, 'FolderSearch');
export const FolderTree = mk(P.TreeStructure, 'FolderTree');
export const GitCompare = mk(P.GitDiff, 'GitCompare');
export const GraduationCap = mk(P.GraduationCap, 'GraduationCap');
export const History = mk(P.ClockCounterClockwise, 'History');
export const Inbox = mk(P.Tray, 'Inbox');
export const Library = mk(P.Books, 'Library');
export const ListChecks = mk(P.ListChecks, 'ListChecks');
export const Minus = mk(P.Minus, 'Minus');
export const Moon = mk(P.Moon, 'Moon');
export const MoreHorizontal = mk(P.DotsThree, 'MoreHorizontal');
export const Mountain = mk(P.Mountains, 'Mountain');
export const PenLine = mk(P.PencilLine, 'PenLine');
export const RotateCcw = mk(P.ArrowCounterClockwise, 'RotateCcw');
export const ScrollText = mk(P.Scroll, 'ScrollText');
export const Search = mk(P.MagnifyingGlass, 'Search');
export const Settings = mk(P.Gear, 'Settings');
export const ShieldCheck = mk(P.ShieldCheck, 'ShieldCheck');
export const Square = mk(P.Square, 'Square');
export const Star = mk(P.Star, 'Star');
export const Sun = mk(P.Sun, 'Sun');
export const Trash2 = mk(P.Trash, 'Trash2');
export const Undo2 = mk(P.ArrowUUpLeft, 'Undo2');
export const Usb = mk(P.Usb, 'Usb');
export const User = mk(P.User, 'User');
export const X = mk(P.X, 'X');
export const SidebarToggle = mk(P.SidebarSimple, 'SidebarToggle');
export const Sparkle = mk(P.Sparkle, 'Sparkle');
export const Broom = mk(P.Broom, 'Broom');
export const ArrowDown = mk(P.ArrowDown, 'ArrowDown');
export const ArrowUp = mk(P.ArrowUp, 'ArrowUp');
export const ClipboardCopy = mk(P.ClipboardText, 'ClipboardCopy');
export const Filter = mk(P.FunnelSimple, 'Filter');
export const Home = mk(P.House, 'Home');
export const Info = mk(P.Info, 'Info');
export const LayoutGrid = mk(P.SquaresFour, 'LayoutGrid');
export const List = mk(P.ListBullets, 'List');
export const Plus = mk(P.Plus, 'Plus');
export const RefreshCw = mk(P.ArrowsClockwise, 'RefreshCw');
export const Pin = mk(P.PushPin, 'Pin');
export const Stack = mk(P.Stack, 'Stack');
export const Link = mk(P.LinkSimple, 'Link');
export const HardDrive = mk(P.HardDrive, 'HardDrive');
export const Package = mk(P.Package, 'Package');
