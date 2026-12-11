import { externals } from "./externals";

function icon(name: keyof typeof import("@ant-design/icons")) {
  return externals().icons[name];
}

export const ApiOutlined = icon("ApiOutlined");
export const CloudServerOutlined = icon("CloudServerOutlined");
export const CodeOutlined = icon("CodeOutlined");
export const DeleteOutlined = icon("DeleteOutlined");
export const DisconnectOutlined = icon("DisconnectOutlined");
export const EditOutlined = icon("EditOutlined");
export const FileOutlined = icon("FileOutlined");
export const FontColorsOutlined = icon("FontColorsOutlined");
export const ImportOutlined = icon("ImportOutlined");
export const KeyOutlined = icon("KeyOutlined");
export const PlusOutlined = icon("PlusOutlined");
export const ReloadOutlined = icon("ReloadOutlined");
export const SearchOutlined = icon("SearchOutlined");
export const SettingOutlined = icon("SettingOutlined");
export const UploadOutlined = icon("UploadOutlined");
