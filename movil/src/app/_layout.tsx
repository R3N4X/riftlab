import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { colors } from "../lib/theme";

export default function RootLayout() {
  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.night },
          headerTintColor: colors.gold,
          headerTitleStyle: { color: colors.ink },
          headerShadowVisible: false,
          headerBackButtonDisplayMode: "minimal",
          contentStyle: { backgroundColor: colors.night },
        }}
      >
        <Stack.Screen name="index" options={{ title: "RiftLab" }} />
        <Stack.Screen name="jugador/[platform]/[riotId]" options={{ title: "Perfil" }} />
        <Stack.Screen name="partida/[platform]/[matchId]" options={{ title: "Partida" }} />
        <Stack.Screen name="en-vivo/[platform]/[puuid]" options={{ title: "Partida en vivo" }} />
        <Stack.Screen name="control" options={{ title: "Control del PC" }} />
        <Stack.Screen name="vincular" options={{ title: "Vincular" }} />
      </Stack>
    </>
  );
}
