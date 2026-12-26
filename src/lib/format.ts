export const HERO_IMAGE = '/src/assets/images/hero_indian_table_1798304429214.jpg';

const CUISINE_IMAGES: Record<string, string> = {
  'South Indian': '/src/assets/images/cuisine_south_indian_1798304429505.jpg',
  Biryani: '/src/assets/images/cuisine_biryani_1798304432866.jpg',
  'North Indian': '/src/assets/images/cuisine_north_indian_1798304431755.jpg',
  Desserts: '/src/assets/images/cuisine_desserts_1798304429566.jpg',
};

const CUISINE_PALETTES: Record<string, { bg: string; fg: string; label: string }> = {
  Chinese: { bg: '#EFECE6', fg: '#443C34', label: 'Wok & Noodles' },
  'Street Food': { bg: '#F4EDE4', fg: '#6E3B18', label: 'Chaat & Snacks' },
  Healthy: { bg: '#EBF0EB', fg: '#264733', label: 'Fresh Bowls' },
  Seafood: { bg: '#EAEFF2', fg: '#234152', label: 'Coastal Kitchen' },
  'South Indian': { bg: '#F2ECE4', fg: '#5E3A1C', label: 'Dosa & Filter Kaapi' },
  Biryani: { bg: '#F3ECE2', fg: '#633717', label: 'Dum & Saffron' },
  'North Indian': { bg: '#F2EBE5', fg: '#5C2F1A', label: 'Tandoor & Curries' },
  Desserts: { bg: '#F4EEF0', fg: '#5E3342', label: 'Mithai & Patisserie' },
};

export function getCuisineImage(cuisine: string): string | null {
  return CUISINE_IMAGES[cuisine] ?? null;
}

export function getCuisinePalette(cuisine: string): { bg: string; fg: string; label: string } {
  return CUISINE_PALETTES[cuisine] ?? { bg: '#F2EFE9', fg: '#4A433B', label: cuisine };
}

export function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export function formatSpiceLevel(level: number): string {
  switch (level) {
    case 0:
      return 'Non-spicy (0/5)';
    case 1:
      return 'Mild (1/5)';
    case 2:
      return 'Gentle (2/5)';
    case 3:
      return 'Medium (3/5)';
    case 4:
      return 'Spicy (4/5)';
    case 5:
      return 'Fiery (5/5)';
    default:
      return `Spice ${level}/5`;
  }
}

export function formatDietLabel(diet: string): string {
  switch (diet) {
    case 'veg':
      return 'Vegetarian';
    case 'jain':
      return 'Jain';
    case 'egg':
      return 'Eggetarian';
    case 'nonveg':
      return 'Non-Veg';
    default:
      return diet;
  }
}

export function formatAllergenLabel(allergen: string): string {
  return allergen.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function formatOrderStatus(status: string): string {
  switch (status) {
    case 'placed':
      return 'Placed';
    case 'confirmed':
      return 'Confirmed';
    case 'preparing':
      return 'Preparing';
    case 'out_for_delivery':
      return 'Out for Delivery';
    case 'delivered':
      return 'Delivered';
    case 'cancelled':
      return 'Cancelled';
    default:
      return status;
  }
}

export function formatPriceBand(band: number): string {
  return '₹'.repeat(Math.max(1, Math.min(4, band)));
}

export function formatTimeShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}
