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
  // The small and Lock Screen sizes fit one ring per provider; wider ones add the session quota.
  const wide = !accessory && widgetEnvironment.widgetFamily !== "systemSmall";
  const rings = providers.flatMap((provider) => {
    const stale = provider.expiresAt > 0 && now >= provider.expiresAt;
    const main = stale ? undefined : provider.windows[0];
    const session =
      wide && !stale && provider.session && now < provider.session.expiresAt
        ? provider.session
        : undefined;
    if (!session) return [{ provider, stale, window: main, label: wide ? main?.label : undefined }];
    return [session, ...(main ? [main] : [])].map((window) => ({
      provider,
      stale,
      window,
      label: window.label,
    }));
  });
  const circles = rings.map(({ provider, stale, window, label }) => {
    // Colored like the iOS Batteries widget: green, then red when nearly empty.
    const low = window !== undefined && window.remaining <= 20;
    const light = appearance === "light";
    const color = low ? (light ? "#ff3b30" : "#ff453a") : light ? "#34c759" : "#30d158";
    // The widget renderer drops the gauge's own value label, so the logo sits on top.
    const ring = (
      <ZStack>
        <Gauge
          value={(window?.remaining ?? 0) / 100}
          modifiers={[gaugeStyle("circularCapacity"), ...(monochrome ? [] : [tint(color)])]}
        />
        <Image
          assetName={provider.name === "Claude" ? "ClaudeMark" : "CodexMark"}
          modifiers={[
            resizable(),
            frame({ width: 24, height: 24 }),
            foregroundStyle(provider.name === "Claude" && !monochrome ? "#d97757" : primary),
          ]}
        />
      </ZStack>
    );
    const percent = (
      <Text
        modifiers={[
          font({ textStyle: accessory ? "headline" : "title2" }),
          foregroundStyle(primary),
        ]}
      >
        {window ? `${window.remaining}%` : "–"}
      </Text>
    );
    const caption = window ? undefined : stale ? text.refresh : provider.detail;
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
        <HStack key={`${provider.name}-${window?.kind}`} spacing={3} modifiers={modifiers}>
          {ring}
          {percent}
        </HStack>
      );
    }
    return (
      <VStack
        key={`${provider.name}-${window?.kind}`}
        spacing={wide ? 6 : 10}
        modifiers={[...modifiers, frame({ maxWidth: Infinity })]}
      >
        {ring}
        {percent}
        {label ? (
          <Text
            modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(1)]}
          >
            {label}
          </Text>
        ) : null}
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
