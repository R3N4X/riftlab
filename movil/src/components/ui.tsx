import { Image } from "expo-image";
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { img, type StaticData } from "../lib/ddragon";
import { colors, radius } from "../lib/theme";

export function Loading({ label = "Cargando…" }: { label?: string }) {
  return (
    <View style={s.center}>
      <ActivityIndicator color={colors.gold} />
      <Text style={s.muted}>{label}</Text>
    </View>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={s.center}>
      <Text style={s.errorText}>{message}</Text>
      {onRetry ? <Button label="Reintentar" onPress={onRetry} /> : null}
    </View>
  );
}

export function Button({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [s.button, (pressed || disabled) && { opacity: 0.6 }]}
      accessibilityRole="button"
    >
      <Text style={s.buttonText}>{label}</Text>
    </Pressable>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <Text style={s.section}>{children}</Text>;
}

export function ChampIcon({ data, championId, size = 40, dim }: { data: StaticData; championId: number; size?: number; dim?: boolean }) {
  const champ = data.champions[championId];
  return (
    <Image
      source={champ ? img.champion(data.version, champ.id) : undefined}
      style={{ width: size, height: size, borderRadius: radius.sm, backgroundColor: colors.raised, opacity: dim ? 0.6 : 1 }}
      transition={150}
      accessibilityLabel={champ?.name}
    />
  );
}

export function ItemIcon({ data, itemId, size = 22 }: { data: StaticData; itemId: number; size?: number }) {
  return (
    <Image
      source={itemId ? img.item(data.version, itemId) : undefined}
      style={{ width: size, height: size, borderRadius: 4, backgroundColor: colors.raised }}
      transition={150}
    />
  );
}

export function SpellIcon({ data, spellId, size = 18 }: { data: StaticData; spellId: number; size?: number }) {
  const file = data.spells[spellId];
  return (
    <Image
      source={file ? img.spell(data.version, file) : undefined}
      style={{ width: size, height: size, borderRadius: 4, backgroundColor: colors.raised }}
    />
  );
}

export const s = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12, minHeight: 200 },
  muted: { color: colors.muted, fontSize: 14 },
  errorText: { color: colors.ink, fontSize: 15, textAlign: "center", lineHeight: 21 },
  button: {
    backgroundColor: colors.gold,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: radius.md,
    alignItems: "center",
  },
  buttonText: { color: colors.night, fontWeight: "700", fontSize: 15 },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    padding: 14,
  },
  section: { color: colors.muted, fontSize: 13, fontWeight: "600", marginTop: 18, marginBottom: 8, marginHorizontal: 2 },
});
