export interface DashboardApp {
  id: string;
  name: string;
  description: string;
  url: string;
  icon: string | null;
  categories: string[];
}
export interface PublicUser {
  name: string;
  email: string | null;
}
export interface SessionResponse {
  maxCardsPerColumn: number;
  user: PublicUser | null;
  title: string;
  subtitle: string;
  icon: string;
}
export interface AppsResponse {
  apps: DashboardApp[];
  updatedAt: string;
}
