import { externals } from "./externals";

function icon(name: keyof typeof import("@ant-design/icons")) {
  return externals().icons[name];
}

export const ArrowLeftOutlined = icon("ArrowLeftOutlined");
export const ArrowUpOutlined = icon("ArrowUpOutlined");
export const ClearOutlined = icon("ClearOutlined");
export const CloseOutlined = icon("CloseOutlined");
export const CloudDownloadOutlined = icon("CloudDownloadOutlined");
export const CloudServerOutlined = icon("CloudServerOutlined");
export const CodeOutlined = icon("CodeOutlined");
export const DeleteOutlined = icon("DeleteOutlined");
export const EditOutlined = icon("EditOutlined");
export const EllipsisOutlined = icon("EllipsisOutlined");
export const EyeOutlined = icon("EyeOutlined");
export const FileTextOutlined = icon("FileTextOutlined");
export const FolderOpenOutlined = icon("FolderOpenOutlined");
export const FolderOutlined = icon("FolderOutlined");
export const ImportOutlined = icon("ImportOutlined");
export const InfoCircleOutlined = icon("InfoCircleOutlined");
export const LinkOutlined = icon("LinkOutlined");
export const PlayCircleOutlined = icon("PlayCircleOutlined");
export const PlusOutlined = icon("PlusOutlined");
export const PoweroffOutlined = icon("PoweroffOutlined");
export const RedoOutlined = icon("RedoOutlined");
export const ReloadOutlined = icon("ReloadOutlined");
export const RightOutlined = icon("RightOutlined");
export const SearchOutlined = icon("SearchOutlined");
export const SettingOutlined = icon("SettingOutlined");
export const SyncOutlined = icon("SyncOutlined");
export const UploadOutlined = icon("UploadOutlined");
