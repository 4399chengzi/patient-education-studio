import { UserService } from "@lark-apaas/client-toolkit/tools/services";
import type { UserInfo } from "@lark-apaas/client-toolkit/tools/services";

const userService = new UserService();

export interface DirectoryUser {
  userId: string;
  name: string;
  department: string;
  employeeNo: string;
  email: string;
}

const i18nText = (value?: { zh_cn?: string; en_us?: string }): string =>
  value?.zh_cn || value?.en_us || "";

export async function searchDirectory(keyword: string): Promise<DirectoryUser[]> {
  const response = await userService.searchUsers({
    query: keyword,
    pageSize: 20,
    needFullFields: true,
  });
  const users: UserInfo[] = response.data?.userList ?? [];
  return users.map((user: UserInfo) => ({
    userId: user.miaodaUserID || user.userID,
    name: i18nText(user.name) || "未命名成员",
    department: i18nText(user.department?.name),
    employeeNo: user.employeeNo ?? "",
    email: user.email ?? "",
  }));
}
