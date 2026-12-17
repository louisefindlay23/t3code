import { Gauge, HStack, Image, Spacer, Text, VStack, ZStack } from "@expo/ui/swift-ui";
import {
  accessibilityElement,
  accessibilityLabel,
  containerBackground,
  environment,
  font,
  foregroundStyle,
  frame,
  gaugeStyle,
  lineLimit,
  resizable,
  tint,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { SubscriptionUsageSnapshot as SubscriptionUsageProps } from "./subscriptionUsageSnapshot";

function SubscriptionUsage(
  props: SubscriptionUsageProps,
  widgetEnvironment: WidgetEnvironment & { showsContainerBackground?: boolean },
) {
  "widget";
  // The extension evaluates this function without the app's module scope.
  // Gallery snapshots can render an old timeline entry after it has expired.
  const now = Math.max(widgetEnvironment.date?.getTime() ?? 0, Date.now());
  const accessory = widgetEnvironment.widgetFamily === "accessoryRectangular";
  const monochrome =
    widgetEnvironment.widgetRenderingMode !== "fullColor" || widgetEnvironment.isLuminanceReduced;
  const mode = props.theme?.mode;
  const appearance =
    mode === "light" || mode === "dark"
      ? mode
      : widgetEnvironment.colorScheme === "dark"
        ? "dark"
        : "light";
  // StandBy can remove the card even in full color; text must then follow the host.
  const palette =
    !accessory && !monochrome && widgetEnvironment.showsContainerBackground !== false
      ? props.theme?.[appearance]
      : undefined;
  const primary = palette?.foreground ?? "primary";
  const secondary = palette?.secondary ?? "secondary";
  // English until the app publishes its first snapshot in the UI language.
  const text = props.text ?? {
    refresh: "Open T3 to refresh",
    openApp: "Open T3",
    noLimits: "No subscription limits available.",
    providerAccessibility: "{provider}. {detail}.",
    windowAccessibility: "{provider}, {window}, {remaining} percent remaining. {reset}. {detail}.",
  };
  const providers = props.providers ?? [
    // oxlint-disable-next-line t3code/no-untranslated-copy -- widget fallback until the app publishes translated text
    { name: "Codex", detail: "Open T3 to connect", windows: [], expiresAt: 0 },
    // oxlint-disable-next-line t3code/no-untranslated-copy -- widget fallback until the app publishes translated text
    { name: "Claude", detail: "Open T3 to connect", windows: [], expiresAt: 0 },
  ];
  const circles = providers.map((provider) => {
    const stale = provider.windows.length > 0 && now >= provider.expiresAt;
    const window = stale ? undefined : provider.windows[0];
    const brand = provider.name === "Claude" ? "#d97757" : primary;
    const low = window !== undefined && window.remaining <= 10;
    const color =
      low && !monochrome
        ? (palette?.danger ?? (widgetEnvironment.colorScheme === "light" ? "#dc2626" : "#fca5a5"))
        : brand;
    // The widget renderer drops the gauge's own value label, so the number sits on top.
    const gauge = (
      <ZStack>
        <Gauge
          value={(window?.remaining ?? 0) / 100}
          modifiers={[gaugeStyle("circularCapacity"), ...(monochrome ? [] : [tint(color)])]}
        />
        <Text
          modifiers={[
            font({ textStyle: "subheadline", weight: "semibold" }),
            foregroundStyle(primary),
          ]}
        >
          {window ? `${window.remaining}%` : "–"}
        </Text>
      </ZStack>
    );
    const logo = (
      <Image
        assetName={provider.name === "Claude" ? "ClaudeMark" : "CodexMark"}
        modifiers={[
          resizable(),
          frame({ width: accessory ? 12 : 20, height: accessory ? 12 : 20 }),
          foregroundStyle(brand),
        ]}
      />
    );
    // A circle reads as weekly, so any other window says which one it is.
    const caption = window
      ? window.kind === "weekly"
        ? undefined
        : window.label
      : stale
        ? text.refresh
        : provider.detail;
    const modifiers = [
      accessibilityElement("ignore"),
      accessibilityLabel(
        window
          ? text.windowAccessibility
              .replace("{provider}", provider.name)
              .replace("{window}", window.label)
              .replace("{remaining}", String(window.remaining))
              .replace("{reset}", window.reset)
              .replace("{detail}", provider.detail)
          : text.providerAccessibility
              .replace("{provider}", provider.name)
              .replace("{detail}", caption ?? provider.detail),
      ),
    ];
    if (accessory) {
      return (
        <HStack key={provider.name} spacing={3} modifiers={modifiers}>
          {gauge}
          {logo}
        </HStack>
      );
    }
    return (
      <VStack
        key={provider.name}
        spacing={6}
        modifiers={[...modifiers, frame({ maxWidth: Infinity })]}
      >
        {gauge}
        {logo}
        {caption ? (
          <Text
            modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(2)]}
          >
            {caption}
          </Text>
        ) : null}
      </VStack>
    );
  });
  return (
    <VStack
      modifiers={[
        ...(props.url ? [widgetURL(props.url)] : []),
        ...(palette
          ? [
              containerBackground(palette.background, "widget"),
              environment("colorScheme", appearance),
            ]
          : []),
      ]}
    >
      {providers.length === 0 ? (
        <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle(secondary)]}>
          {props.checkedAt ? text.noLimits : text.openApp}
        </Text>
      ) : (
        <HStack alignment="top" spacing={accessory ? 8 : 4}>
          {accessory ? <Spacer /> : null}
          {circles}
          {accessory ? <Spacer /> : null}
        </HStack>
      )}
    </VStack>
  );
}

export default createWidget("SubscriptionUsage", SubscriptionUsage);
