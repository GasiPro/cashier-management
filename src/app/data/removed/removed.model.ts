export interface RemovedUser {
  id: string;
  username: string;
}
export interface RemovedItem {
  id: string;
  label: string;
}
export interface RemovedOrder {
  id: number;
  group_id: number | null;
}
export interface RemovedLinks {
  users: RemovedUser[];
  items: RemovedItem[];
  orders: RemovedOrder[];
}
