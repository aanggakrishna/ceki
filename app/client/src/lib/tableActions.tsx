import { useEffect, useState } from "react";
import {
  ArrowsOutCardinalIcon, BedIcon, BeerBottleIcon, BellIcon, BowlFoodIcon, CakeIcon, CigaretteIcon, ClockIcon, CoffeeIcon, CoinIcon,
  ConfettiIcon, CookieIcon, DropIcon, FireIcon, FlowerIcon, GiftIcon, HamburgerIcon, HandsClappingIcon, HandWavingIcon, HeartIcon,
  IceCreamIcon, LightningIcon, MegaphoneIcon, MoonIcon, MusicNotesIcon, PersonSimpleRunIcon, PizzaIcon, SparkleIcon, SunIcon,
  WindIcon, WineIcon,
} from "@phosphor-icons/react";
import { DEFAULT_REACTION_EMOJIS, DEFAULT_TABLE_ACTIONS, type TableActionDef } from "@ceki/shared";
import { supabase } from "./supabase";

/** Icon names allowed in table_actions.icon (migration 0014). */
export const ACTION_ICONS = {
  shake: { Icon: ArrowsOutCardinalIcon, label: "Goyang" },
  coffee: { Icon: CoffeeIcon, label: "Kopi" },
  cigarette: { Icon: CigaretteIcon, label: "Rokok" },
  bowl: { Icon: BowlFoodIcon, label: "Nasi" },
  run: { Icon: PersonSimpleRunIcon, label: "Lari" },
  beer: { Icon: BeerBottleIcon, label: "Botol" },
  wine: { Icon: WineIcon, label: "Gelas" },
  cookie: { Icon: CookieIcon, label: "Jaja" },
  cake: { Icon: CakeIcon, label: "Kue" },
  pizza: { Icon: PizzaIcon, label: "Pizza" },
  burger: { Icon: HamburgerIcon, label: "Burger" },
  icecream: { Icon: IceCreamIcon, label: "Es krim" },
  heart: { Icon: HeartIcon, label: "Hati" },
  clap: { Icon: HandsClappingIcon, label: "Tepuk" },
  wave: { Icon: HandWavingIcon, label: "Lambai" },
  music: { Icon: MusicNotesIcon, label: "Musik" },
  fire: { Icon: FireIcon, label: "Api" },
  lightning: { Icon: LightningIcon, label: "Petir" },
  moon: { Icon: MoonIcon, label: "Bulan" },
  sun: { Icon: SunIcon, label: "Matahari" },
  bell: { Icon: BellIcon, label: "Bel" },
  gift: { Icon: GiftIcon, label: "Hadiah" },
  coin: { Icon: CoinIcon, label: "Koin" },
  flower: { Icon: FlowerIcon, label: "Bunga" },
  drop: { Icon: DropIcon, label: "Tetes" },
  wind: { Icon: WindIcon, label: "Angin" },
  confetti: { Icon: ConfettiIcon, label: "Konfeti" },
  megaphone: { Icon: MegaphoneIcon, label: "Toa" },
  clock: { Icon: ClockIcon, label: "Jam" },
  bed: { Icon: BedIcon, label: "Tidur" },
} as const;
export type ActionIconName = keyof typeof ACTION_ICONS;

export const EFFECT_LABEL: Record<TableActionDef["effect"], string> = {
  none: "Tanpa efek",
  shake: "Meja bergoyang",
  smoke: "Asap",
  ants: "Semut berjalan",
};

export function ActionIcon({ name, size = 30 }: { name: string | undefined; size?: number }) {
  const Icon = (name && name in ACTION_ICONS ? ACTION_ICONS[name as ActionIconName].Icon : SparkleIcon);
  return <Icon size={size} weight="duotone" />;
}

type SocialLists = { actions: TableActionDef[]; emojis: string[] };
let cached: SocialLists | null = null;
let pending: Promise<SocialLists> | null = null;

/** Active actions and emojis from master data; built-in lists until loaded or when the database is unavailable. */
function loadSocialLists(): Promise<SocialLists> {
  pending ??= (async () => {
    const result: SocialLists = { actions: DEFAULT_TABLE_ACTIONS, emojis: DEFAULT_REACTION_EMOJIS };
    if (supabase) {
      const [actions, emojis] = await Promise.all([supabase.rpc("get_table_actions"), supabase.rpc("get_reaction_emojis")]);
      if (!actions.error && Array.isArray(actions.data)) result.actions = actions.data as TableActionDef[];
      if (!emojis.error && Array.isArray(emojis.data)) result.emojis = (emojis.data as { emoji: string }[]).map((row) => row.emoji);
    }
    cached = result;
    return result;
  })().catch(() => ({ actions: DEFAULT_TABLE_ACTIONS, emojis: DEFAULT_REACTION_EMOJIS }));
  return pending;
}

export function useSocialLists(): SocialLists {
  const [lists, setLists] = useState<SocialLists>(() => cached ?? { actions: DEFAULT_TABLE_ACTIONS, emojis: DEFAULT_REACTION_EMOJIS });
  useEffect(() => {
    let alive = true;
    void loadSocialLists().then((value) => { if (alive) setLists(value); });
    return () => { alive = false; };
  }, []);
  return lists;
}
