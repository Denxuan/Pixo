import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useSshAppearanceStore } from "@/stores/sshAppearance";
import { isDarkTheme } from "@/utils/theme";
import { useSettingsStore } from "@/stores/settings";
import {
  resolvePalette,
  sshCursorStyles,
  sshFonts,
  sshThemes,
  terminalFontFamily,
  type SshCursorStyle,
  type SshFontId,
  type SshPalette,
  type SshPaletteKey,
  type SshThemeId,
} from "@/utils/sshAppearance";

const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
const subscribeScheme = (onChange: () => void) => {
  colorScheme.addEventListener("change", onChange);
  return () => colorScheme.removeEventListener("change", onChange);
};

const standardKeys = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"] as const;
const brightKeys = ["brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"] as const;
const faceKeys = ["background", "foreground", "cursor", "selection"] as const;

export default function TerminalAppearance({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const mode = useSettingsStore((state) => state.mode);
  const systemDark = useSyncExternalStore(subscribeScheme, () => colorScheme.matches);
  const dark = isDarkTheme(mode, systemDark);
  const appearance = useSshAppearanceStore();
  const palette = resolvePalette(appearance.themeId, appearance.custom, dark);
  const fontFamily = terminalFontFamily(appearance.fontId, appearance.customFont);

  function colorLabel(key: SshPaletteKey) {
    return t(`zdx.label.ssh.color${key[0].toUpperCase()}${key.slice(1)}`);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => { if (!next) onClose(); }}
      title={t("zdx.label.ssh.appearance")}
      footer={(
        <>
          <Button variant="outline" onClick={() => appearance.resetAppearance()}>{t("zdx.label.ssh.resetAppearance")}</Button>
          <Button onClick={onClose}>{t("zdx.label.ssh.confirm")}</Button>
        </>
      )}
    >
      <div className="flex flex-col gap-4">
        <div
          role="img"
          aria-label={t("zdx.label.ssh.preview")}
          className="rounded-md px-3 py-3"
          style={{ background: palette.background, color: palette.foreground, fontFamily, fontSize: appearance.fontSize, letterSpacing: appearance.letterSpacing }}
        >
          <span style={{ color: palette.green }}>Aa</span>{" "}
          <span style={{ color: palette.blue }}>Bb</span>{" "}
          <span style={{ color: palette.yellow }}>Cc</span>{" "}
          <span style={{ color: palette.red }}>Dd</span>{" "}
          <span style={{ color: palette.cyan }}>Ee</span>
        </div>
        <SettingGroup title={t("zdx.label.ssh.highlight")}>
          <SettingRow label={t("zdx.label.ssh.theme")} description={t("zdx.text.ssh.themeHint")}>
            <Select
              label={t("zdx.label.ssh.theme")}
              className="w-44"
              value={appearance.themeId}
              onValueChange={(value) => appearance.setThemeId(value as SshThemeId)}
              options={sshThemes.map((theme) => ({ value: theme, label: t(`zdx.label.ssh.theme${theme[0].toUpperCase()}${theme.slice(1)}`) }))}
            />
          </SettingRow>
          <SettingRow label={t("zdx.label.ssh.contrast")} description={t("zdx.text.ssh.contrast")}>
            <Switch label={t("zdx.label.ssh.contrast")} checked={appearance.contrast} onCheckedChange={appearance.setContrast} />
          </SettingRow>
          {appearance.themeId !== "custom" && (
            <SettingRow label={t("zdx.label.ssh.customizeTheme")}>
              <Button variant="outline" onClick={() => appearance.beginCustom(palette)}>{t("zdx.label.ssh.customizeTheme")}</Button>
            </SettingRow>
          )}
          {appearance.themeId === "custom" && (
            <SettingRow stacked label={t("zdx.label.ssh.themeCustom")}>
              <ColorGrid keys={faceKeys} palette={appearance.custom} label={colorLabel} onChange={appearance.setCustomColor} />
              <p className="text-xs text-muted-foreground">{t("zdx.label.ssh.colorStandard")}</p>
              <ColorGrid keys={standardKeys} palette={appearance.custom} label={colorLabel} onChange={appearance.setCustomColor} />
              <p className="text-xs text-muted-foreground">{t("zdx.label.ssh.colorBright")}</p>
              <ColorGrid keys={brightKeys} palette={appearance.custom} label={colorLabel} onChange={appearance.setCustomColor} />
            </SettingRow>
          )}
        </SettingGroup>
        <SettingGroup title={t("zdx.label.ssh.font")}>
          <SettingRow label={t("zdx.label.ssh.font")}>
            <Select
              label={t("zdx.label.ssh.font")}
              className="w-44"
              value={appearance.fontId}
              onValueChange={(value) => appearance.setFontId(value as SshFontId)}
              options={sshFonts.map((font) => ({ value: font, label: t(`zdx.label.ssh.font${font[0].toUpperCase()}${font.slice(1)}`) }))}
            />
          </SettingRow>
          {appearance.fontId === "custom" && (
            <SettingRow label={t("zdx.label.ssh.fontCustom")}>
              <Input
                aria-label={t("zdx.label.ssh.fontCustom")}
                className="w-44"
                placeholder={t("zdx.placeholder.ssh.customFont")}
                value={appearance.customFont}
                onChange={(event) => appearance.setCustomFont(event.target.value)}
              />
            </SettingRow>
          )}
          <SettingRow label={t("zdx.label.ssh.fontSize")}>
            <Input type="number" aria-label={t("zdx.label.ssh.fontSize")} className="w-24" min={11} max={24} value={appearance.fontSize} onChange={(event) => appearance.setFontSize(Number(event.target.value))} />
          </SettingRow>
          <SettingRow label={t("zdx.label.ssh.lineHeight")}>
            <Input type="number" aria-label={t("zdx.label.ssh.lineHeight")} className="w-24" min={1} max={2} step={0.1} value={appearance.lineHeight} onChange={(event) => appearance.setLineHeight(Number(event.target.value))} />
          </SettingRow>
          <SettingRow label={t("zdx.label.ssh.letterSpacing")}>
            <Input type="number" aria-label={t("zdx.label.ssh.letterSpacing")} className="w-24" min={0} max={6} value={appearance.letterSpacing} onChange={(event) => appearance.setLetterSpacing(Number(event.target.value))} />
          </SettingRow>
          <SettingRow label={t("zdx.label.ssh.cursor")}>
            <Select
              label={t("zdx.label.ssh.cursor")}
              className="w-32"
              value={appearance.cursorStyle}
              onValueChange={(value) => appearance.setCursorStyle(value as SshCursorStyle)}
              options={sshCursorStyles.map((style) => ({ value: style, label: t(`zdx.label.ssh.cursor${style[0].toUpperCase()}${style.slice(1)}`) }))}
            />
          </SettingRow>
          <SettingRow label={t("zdx.label.ssh.cursorBlink")}>
            <Switch label={t("zdx.label.ssh.cursorBlink")} checked={appearance.cursorBlink} onCheckedChange={appearance.setCursorBlink} />
          </SettingRow>
        </SettingGroup>
        <SettingGroup title={t("zdx.label.ssh.behavior")}>
          <SettingRow label={t("zdx.label.ssh.scrollback")} description={t("zdx.text.ssh.scrollback")}>
            <Input type="number" aria-label={t("zdx.label.ssh.scrollback")} className="w-28" min={1000} max={100000} step={1000} value={appearance.scrollback} onChange={(event) => appearance.setScrollback(Number(event.target.value))} />
          </SettingRow>
          <SettingRow label={t("zdx.label.ssh.confirmPaste")} description={t("zdx.text.ssh.confirmPaste")}>
            <Switch label={t("zdx.label.ssh.confirmPaste")} checked={appearance.confirmPaste} onCheckedChange={appearance.setConfirmPaste} />
          </SettingRow>
          <SettingRow label={t("zdx.label.ssh.copySkipsHistory")} description={t("zdx.text.ssh.copySkipsHistory")}>
            <Switch label={t("zdx.label.ssh.copySkipsHistory")} checked={appearance.copySkipsHistory} onCheckedChange={appearance.setCopySkipsHistory} />
          </SettingRow>
        </SettingGroup>
      </div>
    </Dialog>
  );
}

function ColorGrid({
  keys,
  palette,
  label,
  onChange,
}: {
  keys: readonly SshPaletteKey[];
  palette: SshPalette;
  label: (key: SshPaletteKey) => string;
  onChange: (key: SshPaletteKey, value: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
      {keys.map((key) => (
        <label key={key} className="flex items-center gap-2">
          <input
            aria-label={label(key)}
            type="color"
            value={palette[key]}
            onChange={(event) => onChange(key, event.target.value)}
            className="h-7 w-9 cursor-pointer border-0 bg-transparent p-0"
          />
          <span className="text-xs">{label(key)}</span>
        </label>
      ))}
    </div>
  );
}
