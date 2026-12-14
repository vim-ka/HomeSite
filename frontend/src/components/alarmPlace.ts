const PLACES: [RegExp, string, string?][] = [   // alarm code → the page that shows its cause, (for non-admins)
  [/^sms_/, "/settings#tab-sms", "/events"],
  [/^svc:mqtt$/, "/settings#mqtt", "/events"],
  [/^svc:gateway$/, "/settings#gateway", "/events"],
  [/^(board_lost:|no_link$)/, "/settings#tab-devices", "/events"],
  [/^(internet_down|lan_down)$/, "/events"],
  [/^(ups_|mains_voltage:)/, "/ups"],
  [/^room:/, "/dashboard"],
];

/** Where «Подробнее» of the alarm banner leads; the settings tabs are admin only. Everything else is on the scheme. */
export function alarmPlace(code: string, isAdmin: boolean): string {
  const hit = PLACES.find(([re]) => re.test(code));
  return hit ? (!isAdmin && hit[2]) || hit[1] : "/scheme";
}
