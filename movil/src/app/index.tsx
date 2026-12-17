import { Image } from "expo-image";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { KeyboardAvoidingView, Platform as OS, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Button } from "../components/ui";
import { DEFAULT_PLATFORM, LEGAL_NOTICE_ES, PLATFORMS, type Platform } from "../lib/constants";
import { getStaticData, img } from "../lib/ddragon";
import { getRecent, removeRecent, type RecentPlayer } from "../lib/recent";
import { parseRiotId } from "../lib/riot";
import { colors, radius } from "../lib/theme";

const riotIdParam = (gameName: string, tagLine: string) => `${gameName}#${tagLine}`;

export default function Home() {
  const [text, setText] = useState("");
  const [platform, setPlatform] = useState<Platform>(DEFAULT_PLATFORM);
  const [showServers, setShowServers] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [recent, setRecent] = useState<RecentPlayer[]>([]);
  const [version, setVersion] = useState<string | null>(null);

  // Al volver a esta pantalla se actualiza la lista de recientes.
  useFocusEffect(
    useCallback(() => {
      getRecent().then(setRecent);
      getStaticData()
        .then((d) => setVersion(d.version))
        .catch(() => {});
    }, []),
  );

  const open = (p: Platform, gameName: string, tagLine: string) =>
    router.push({ pathname: "/jugador/[platform]/[riotId]", params: { platform: p, riotId: riotIdParam(gameName, tagLine) } });

  const search = () => {
    const id = parseRiotId(text);
    if (!id) {
      setHint("Escribe el Riot ID completo, con el tag. Por ejemplo, Nombre#LAS.");
      return;
    }
    setHint(null);
    open(platform, id.gameName, id.tagLine);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={OS.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={st.page} keyboardShouldPersistTaps="handled">
        <Pressable
          style={({ pressed }) => [st.control, pressed && { opacity: 0.75 }]}
          onPress={() => router.push("/control")}
          accessibilityRole="button"
          accessibilityLabel="Control del PC"
        >
          <Text style={st.controlTitle}>Control del PC</Text>
          <Text style={st.controlText}>Acepta la partida, bloquea y elige campeón desde aquí.</Text>
        </Pressable>
        <Text style={st.title}>Busca un jugador</Text>
        <View style={st.searchRow}>
          <Pressable style={st.server} onPress={() => setShowServers((v) => !v)} accessibilityLabel="Cambiar servidor">
            <Text style={st.serverText}>{PLATFORMS[platform].label}</Text>
          </Pressable>
          <TextInput
            style={st.input}
            value={text}
            onChangeText={setText}
            placeholder="Nombre#TAG"
            placeholderTextColor={colors.dim}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={search}
          />
        </View>
        {showServers ? (
          <View style={st.servers}>
            {(Object.keys(PLATFORMS) as Platform[]).map((p) => (
              <Pressable
                key={p}
                onPress={() => {
                  setPlatform(p);
                  setShowServers(false);
                }}
                style={[st.chip, p === platform && st.chipOn]}
              >
                <Text style={[st.chipText, p === platform && { color: colors.night }]}>{PLATFORMS[p].label}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {hint ? <Text style={st.hint}>{hint}</Text> : null}
        <Button label="Buscar" onPress={search} />

        {recent.length > 0 ? (
          <>
            <Text style={st.section}>Buscados hace poco</Text>
            <View style={st.list}>
              {recent.map((p) => (
                <Pressable
                  key={`${p.platform}:${p.gameName}#${p.tagLine}`}
                  onPress={() => open(p.platform, p.gameName, p.tagLine)}
                  onLongPress={() => removeRecent(p).then(setRecent)}
                  style={({ pressed }) => [st.recent, pressed && { opacity: 0.7 }]}
                >
                  <Image
                    source={version && p.profileIconId != null ? img.profileIcon(version, p.profileIconId) : undefined}
                    style={st.avatar}
                  />
                  <Text style={st.recentName} numberOfLines={1}>
                    {p.gameName}
                    <Text style={st.tag}> #{p.tagLine}</Text>
                  </Text>
                  <Text style={st.recentServer}>{PLATFORMS[p.platform].label}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={st.small}>Mantén presionado un jugador para quitarlo de la lista.</Text>
          </>
        ) : null}

        <Text style={st.legal}>{LEGAL_NOTICE_ES}</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  page: { padding: 16, gap: 12, paddingBottom: 40 },
  control: { backgroundColor: colors.surface, borderColor: colors.gold, borderWidth: 1, borderRadius: radius.lg, padding: 14, gap: 4 },
  controlTitle: { color: colors.gold, fontSize: 17, fontWeight: "700" },
  controlText: { color: colors.muted, fontSize: 14 },
  title: { color: colors.ink, fontSize: 26, fontWeight: "700", marginTop: 8 },
  searchRow: { flexDirection: "row", gap: 8 },
  server: {
    backgroundColor: colors.raised,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    justifyContent: "center",
  },
  serverText: { color: colors.gold, fontWeight: "700", fontSize: 15 },
  input: {
    flex: 1,
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.md,
    color: colors.ink,
    fontSize: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  servers: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { backgroundColor: colors.raised, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6 },
  chipOn: { backgroundColor: colors.gold },
  chipText: { color: colors.ink, fontSize: 13, fontWeight: "600" },
  hint: { color: colors.loss, fontSize: 13 },
  section: { color: colors.muted, fontSize: 13, fontWeight: "600", marginTop: 16 },
  list: { backgroundColor: colors.surface, borderRadius: radius.lg, overflow: "hidden" },
  recent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomColor: colors.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  avatar: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.raised },
  recentName: { color: colors.ink, fontSize: 15, flex: 1 },
  tag: { color: colors.dim },
  recentServer: { color: colors.muted, fontSize: 12 },
  small: { color: colors.dim, fontSize: 12 },
  legal: { color: colors.dim, fontSize: 11, lineHeight: 15, marginTop: 24 },
});
