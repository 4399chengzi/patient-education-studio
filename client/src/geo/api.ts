import { requestJson } from "@/lib/http";
import type {
  GeoAdminConfigUpdate,
  GeoAdminConfigView,
  GeoAdminSyncResult,
  GeoDashboardOverview,
  GeoDashboardQuery,
  GeoProductListResult,
  GeoTestResult,
} from "@shared/geo";

export const geoAdminApi = {
  getConfig: (): Promise<GeoAdminConfigView> =>
    requestJson<GeoAdminConfigView>("/api/admin/integrations/geo"),

  updateConfig: (patch: GeoAdminConfigUpdate): Promise<GeoAdminConfigView> =>
    requestJson<GeoAdminConfigView>("/api/admin/integrations/geo", {
      method: "PUT",
      data: patch,
    }),

  test: (): Promise<GeoTestResult> =>
    requestJson<GeoTestResult>("/api/admin/integrations/geo/test", {
      method: "POST",
    }),

  sync: (): Promise<GeoAdminSyncResult> =>
    requestJson<GeoAdminSyncResult>("/api/admin/integrations/geo/sync", {
      method: "POST",
    }),

  dashboard: (query?: GeoDashboardQuery): Promise<GeoDashboardOverview> => {
    const params = new URLSearchParams();
    if (query?.category) params.set("category", query.category);
    if (query?.productId) params.set("productId", query.productId);
    if (query?.start) params.set("start", query.start);
    if (query?.end) params.set("end", query.end);
    if (query?.platform) params.set("platform", query.platform);
    const queryString = params.toString();
    return requestJson<GeoDashboardOverview>(
      `/api/admin/integrations/geo/dashboard${queryString ? `?${queryString}` : ""}`,
    );
  },
};

export const geoInternalApi = {
  products: (): Promise<GeoProductListResult> =>
    requestJson<GeoProductListResult>("/api/internal/geo/products"),
};
