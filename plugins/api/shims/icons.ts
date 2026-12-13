import { externals } from "./externals";

function icon(name: keyof typeof import("@ant-design/icons")) {
  return externals().icons[name];
}

export const ApiOutlined = icon("ApiOutlined");
export const ArrowUpOutlined = icon("ArrowUpOutlined");
export const CheckOutlined = icon("CheckOutlined");
export const ClearOutlined = icon("ClearOutlined");
export const CloseOutlined = icon("CloseOutlined");
export const CopyOutlined = icon("CopyOutlined");
export const DeleteOutlined = icon("DeleteOutlined");
export const DownloadOutlined = icon("DownloadOutlined");
export const EditOutlined = icon("EditOutlined");
export const EllipsisOutlined = icon("EllipsisOutlined");
export const EnvironmentOutlined = icon("EnvironmentOutlined");
export const ExportOutlined = icon("ExportOutlined");
export const FileTextOutlined = icon("FileTextOutlined");
export const FolderOpenOutlined = icon("FolderOpenOutlined");
export const FolderOutlined = icon("FolderOutlined");
export const GlobalOutlined = icon("GlobalOutlined");
export const HistoryOutlined = icon("HistoryOutlined");
export const ImportOutlined = icon("ImportOutlined");
export const KeyOutlined = icon("KeyOutlined");
export const PlayCircleOutlined = icon("PlayCircleOutlined");
export const PlusOutlined = icon("PlusOutlined");
export const PoweroffOutlined = icon("PoweroffOutlined");
export const ReloadOutlined = icon("ReloadOutlined");
export const SafetyCertificateOutlined = icon("SafetyCertificateOutlined");
export const SearchOutlined = icon("SearchOutlined");
export const SaveOutlined = icon("SaveOutlined");
export const SendOutlined = icon("SendOutlined");
export const SettingOutlined = icon("SettingOutlined");
export const StopOutlined = icon("StopOutlined");
export const UndoOutlined = icon("UndoOutlined");
export const UploadOutlined = icon("UploadOutlined");
