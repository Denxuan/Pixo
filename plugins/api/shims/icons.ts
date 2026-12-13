import { externals } from "./externals";

function icon(name: keyof typeof import("@ant-design/icons")) {
  return externals().icons[name];
}

export const ApiOutlined = icon("ApiOutlined");
export const ArrowUpOutlined = icon("ArrowUpOutlined");
export const CopyOutlined = icon("CopyOutlined");
export const DeleteOutlined = icon("DeleteOutlined");
export const EditOutlined = icon("EditOutlined");
export const EllipsisOutlined = icon("EllipsisOutlined");
export const FileTextOutlined = icon("FileTextOutlined");
export const FolderOpenOutlined = icon("FolderOpenOutlined");
export const FolderOutlined = icon("FolderOutlined");
export const HistoryOutlined = icon("HistoryOutlined");
export const ImportOutlined = icon("ImportOutlined");
export const KeyOutlined = icon("KeyOutlined");
export const PlusOutlined = icon("PlusOutlined");
export const ReloadOutlined = icon("ReloadOutlined");
export const SendOutlined = icon("SendOutlined");
export const SettingOutlined = icon("SettingOutlined");
export const StopOutlined = icon("StopOutlined");
export const UploadOutlined = icon("UploadOutlined");
