import { describe, expect, it } from "vitest";
import { rebase } from "@/lib/ipad-paths";

const OLD =
  "/private/var/mobile/Containers/Data/Application/0337B4A8-792E-473B-83A9-63285BF9058A";
const OLDER =
  "/var/mobile/Containers/Data/Application/1D8CD0B9-77A7-49B4-A6F2-C42EF0CC3370";
const HOME =
  "/private/var/mobile/Containers/Data/Application/AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE";

describe("saved paths after the iPad app's folder moved", () => {
  it("follow it, from any earlier container, in keys and in JSON", () => {
    const saved = JSON.stringify({
      sharedProjects: { a: `${OLD}/Documents/Latex4All/Thesis` },
      recent: [`${OLDER}/Documents/Latex4All/Talk`],
    });
    const moved = JSON.parse(rebase(saved, HOME));
    expect(moved.sharedProjects.a).toBe(`${HOME}/Documents/Latex4All/Thesis`);
    expect(moved.recent[0]).toBe(`${HOME}/Documents/Latex4All/Talk`);
    expect(rebase(`latex4all-workspace:${OLD}/Documents/x`, HOME)).toBe(
      `latex4all-workspace:${HOME}/Documents/x`,
    );
  });
  it("leave other paths alone", () => {
    const mac = "/Users/me/Seafile/Thesis";
    expect(rebase(mac, HOME)).toBe(mac);
  });
});
