import type { Allergen, City, DietType } from '../../shared/types.ts';

export interface DemoProfileSeed {
  id: string;
  name: string;
  email: string;
  city: City;
  address: string;
  lat: number;
  lng: number;
  diet: DietType;
  allergens: Allergen[];
  budget_default: number | null;
  spice_max: number;
}

/**
 * Pre-seeded demo diner profiles covering all 6 cities, all dietary rules,
 * and representative allergen constraints from twiggy_genie_v1/intents.json.
 * No credentials or raw tokens are stored here; Bearer tokens are minted in Phase 2.
 */
export const DEMO_PROFILES: readonly DemoProfileSeed[] = [
  {
    id: 'user_ananya_blr',
    name: 'Ananya Rao',
    email: 'ananya.demo@twiggy.local',
    city: 'Bengaluru',
    address: '14 Indiranagar 100 Feet Road, Bengaluru 560038',
    lat: 12.9784,
    lng: 77.6408,
    diet: 'veg',
    allergens: ['peanut'],
    budget_default: 300,
    spice_max: 5,
  },
  {
    id: 'user_meera_bom',
    name: 'Meera Shah',
    email: 'meera.demo@twiggy.local',
    city: 'Mumbai',
    address: '28 Carter Road, Bandra West, Mumbai 400050',
    lat: 19.0607,
    lng: 72.8235,
    diet: 'jain',
    allergens: [],
    budget_default: 500,
    spice_max: 2,
  },
  {
    id: 'user_karthik_maa',
    name: 'Karthik Subramanian',
    email: 'karthik.demo@twiggy.local',
    city: 'Chennai',
    address: '9 Besant Avenue, Adyar, Chennai 600020',
    lat: 13.0012,
    lng: 80.2565,
    diet: 'nonveg',
    allergens: ['shellfish'],
    budget_default: 650,
    spice_max: 4,
  },
  {
    id: 'user_kabir_del',
    name: 'Kabir Malhotra',
    email: 'kabir.demo@twiggy.local',
    city: 'Delhi',
    address: '42 Khan Market, New Delhi 110003',
    lat: 28.6001,
    lng: 77.227,
    diet: 'jain',
    allergens: ['gluten'],
    budget_default: 450,
    spice_max: 3,
  },
  {
    id: 'user_zoya_hyd',
    name: 'Zoya Khan',
    email: 'zoya.demo@twiggy.local',
    city: 'Hyderabad',
    address: '17 Road No. 12, Banjara Hills, Hyderabad 500034',
    lat: 17.4126,
    lng: 78.4398,
    diet: 'veg',
    allergens: ['soy', 'dairy'],
    budget_default: 350,
    spice_max: 4,
  },
  {
    id: 'user_rohan_pnq',
    name: 'Rohan Kulkarni',
    email: 'rohan.demo@twiggy.local',
    city: 'Pune',
    address: '112 Lane 6, Koregaon Park, Pune 411001',
    lat: 18.5362,
    lng: 73.8939,
    diet: 'egg',
    allergens: ['tree_nut'],
    budget_default: 400,
    spice_max: 4,
  },
] as const;
