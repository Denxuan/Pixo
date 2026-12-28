import { externals } from "./externals";

function icon(name: keyof typeof import("@ant-design/icons")) {
  return externals().icons[name];
}

export const AimOutlined = icon("AimOutlined");
export const ArrowLeftOutlined = icon("ArrowLeftOutlined");
export const ApiOutlined = icon("ApiOutlined");
export const CloseOutlined = icon("CloseOutlined");
export const CloudOutlined = icon("CloudOutlined");
export const CloudServerOutlined = icon("CloudServerOutlined");
export const CodeOutlined = icon("CodeOutlined");
export const DatabaseOutlined = icon("DatabaseOutlined");
export const DeleteOutlined = icon("DeleteOutlined");
export const DesktopOutlined = icon("DesktopOutlined");
export const DisconnectOutlined = icon("DisconnectOutlined");
export const EditOutlined = icon("EditOutlined");
export const FileAddOutlined = icon("FileAddOutlined");
export const FileOutlined = icon("FileOutlined");
export const FolderAddOutlined = icon("FolderAddOutlined");
export const FontColorsOutlined = icon("FontColorsOutlined");
export const ImportOutlined = icon("ImportOutlined");
export const KeyOutlined = icon("KeyOutlined");
export const PlusOutlined = icon("PlusOutlined");
export const ReloadOutlined = icon("ReloadOutlined");
export const SearchOutlined = icon("SearchOutlined");
export const SettingOutlined = icon("SettingOutlined");
export const UploadOutlined = icon("UploadOutlined");

export const FolderOutlined = icon("FolderOutlined");
