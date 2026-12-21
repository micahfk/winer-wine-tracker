// Winer — snap a wine label, list or shelf; get a personal score, tasting notes, wishlist and cellar tracking.
// Matching runs in the phone's browser to keep Worker CPU tiny (free plan = 10 ms CPU/request).
// Bindings: AI (Workers AI), DB (D1 database, tables in schema.sql), IMAGES (R2 bucket for photos and backups).
// Settings: ACCESS_TEAM, ACCESS_AUD, ALLOWED_EMAIL (required; comma separated for more than one person), PROFILE (JSON),
//           ANTHROPIC_API_KEY + APIFY_TOKEN (optional paid extras).
// Optional: VIVINO=1 (Vivino community scores and tasting notes), IMG_HOSTS (extra image hosts for /img, comma separated),
//           CHAT_COPY=1 (keep JSON copies of the list in R2 for outside tools),
//           VINTAGE_CHART (JSON vintage scores used in the predicted score, see README).

// ---------- lock: Cloudflare Access (email login) ----------
let CERTS = null, CERTS_AT = 0;
function b64urlBytes(s) { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
function b64urlJson(s) { return JSON.parse(new TextDecoder().decode(b64urlBytes(s))); }
async function certs(team, force) {
  if (!force && CERTS && Date.now() - CERTS_AT < 3600e3) return CERTS;
  const r = await fetch(`https://${team}/cdn-cgi/access/certs`);
  CERTS = await r.json(); CERTS_AT = Date.now(); return CERTS;
}
function cookie(req, name) { const m = (req.headers.get("cookie") || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)")); return m ? m[1] : null; }
async function who(request, env) {
  const url = new URL(request.url);
  if (env.DEV_OPEN === "1" && (url.hostname === "localhost" || url.hostname === "127.0.0.1")) return "dev@localhost";
  const token = request.headers.get("Cf-Access-Jwt-Assertion") || cookie(request, "CF_Authorization");
  const allow = String(env.ALLOWED_EMAIL || "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
  if (!token || !env.ACCESS_TEAM || !env.ACCESS_AUD || !allow.length) return null;
  try {
    const [h, p, s] = token.split(".");
    const head = b64urlJson(h), body = b64urlJson(p);
    let ks = await certs(env.ACCESS_TEAM), jwk = (ks.keys || []).find((k) => k.kid === head.kid);
    if (!jwk) { ks = await certs(env.ACCESS_TEAM, true); jwk = (ks.keys || []).find((k) => k.kid === head.kid); }
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlBytes(s), new TextEncoder().encode(h + "." + p));
    const aud = Array.isArray(body.aud) ? body.aud : [body.aud];
    if (!ok || !aud.includes(env.ACCESS_AUD) || body.exp * 1000 < Date.now() || body.iss !== `https://${env.ACCESS_TEAM}`) return null;
    if (!allow.includes(String(body.email || "").toLowerCase())) return null;
    return body.email;
  } catch { return null; }
}

// ---------- refuse changes sent from other websites; don't allow framing ----------
function fromThisSite(request, url) {
  if (request.method === "GET" || request.method === "HEAD") return true;
  const o = request.headers.get("Origin");
  if (o) return o === url.origin;
  return request.headers.get("Sec-Fetch-Site") === "same-origin";
}
const SEC_HEADERS = { "x-frame-options": "DENY", "content-security-policy": "frame-ancestors 'none'", "x-content-type-options": "nosniff" };
function withSec(res) { const r = new Response(res.body, res); for (const k in SEC_HEADERS) r.headers.set(k, SEC_HEADERS[k]); return r; }
const ICON192 = "iVBORw0KGgoAAAANSUhEUgAAAMAAAADACAMAAABlApw1AAAASFBMVEX08OT07+Tw6t/k29DRxLq6sKjWqJHJoUqup53GkmOUjoa/aV+5VlO3Slq0PlV8dGhoYlxwUEtNR0GcLj9iNDYyKyYfGRQaFBB7er4CAAAFxUlEQVR42u2ca5OzKgyAXwRvUKvFBv//Pz0B1Gp3a3e3qHAm+bCz02ln8kBuxsC/IXH5RwAEQAAEQAAEQAAEQAAEQAAEQAAEQAAEQAAEQAAEQAAEQAAEQAAEQAAEQAAEsJsYANAoXZcnBGDAatxKKat8FMEYxA+Ailu1vdaVlG3bdbj6uAmSMdZFDOA1r7zeTmswqy+0CCCjBEDVveZW8S96z9IhQB4bgBlX3an+SvNRAAF4RAAGUPdJ9R/9IGPBvPhTAGszTvd3q74SjgC38wFw4a3N4LqbX/4yR4D2dADBeS5/ZDPWPxDz8UGFANX5AOzfj6KhrqzJW7+tJgabCMTpANYO3kdDqNhCcpgTAT8dwGn2bh01ZyvhZkoEzJwNYO2AZdvf6TL2JM6KNAsWRz8F2F7HbrIcLCikcMAwA+izAVq2VAOsPNHobGn41pt5O6fiQOXcBwB+ea0akE+WwkWOOW3kAG//i4BvFrVEoETwAYCzAxdHxZOdZ37NJXulp2HB6tEPANwy2nxk2Bep5jD1rZpxALiKxsVR8QWATy7wIt+yYKn4E4B8CkNQoe3nWBcJvtyBQcvWxAwg2ddoiKW1zEX1LkmxYI80nwB07M/BJA4Azf5qCSYOAMPZH4syiMMHRi+GdAHavzqBjiMPjE7wI1u2lVJ8AD6VZW8Le7iVTm6wjF9tBAA+E6h+W8qH1P6TIopqdLah4roll3IlF/tZEcXzwMOGfqG/JxBRPJEtbOi1/o3XWl1QlP+/uV75j1znCIC3NqRm9WcEdW1YFG2VRy7Lms0NqC+z1G4LFIuisbUo6IrNDbgsxG1BwaJoLS7roVcA9dKAJiOqRbgg9Hl7vd1044cH3Adzm7wgoA9/DuC3QGwAjPrjVycbYlG9oemWW6CKApvWXBRFs94BCzBcxx0I6AIBAIyYtqApFo1QvvaB3j46Tz4Q0AVCvGLSPpI2xaoPmj1Fof5+nyyoCJcFwrwj821q4TtzhVKNQktSj0JCrYNQWWbhLCgIgG8hIoBQ33rxUyau+dTjjeY1q/NjUauXtZxarj/H3aqGuGYlnBHVr3MxLrtS9fgfy8pSRwbgItGLikitq2mFBiRKiG3cxr0JENf3BBcVMoYGHDXoNgqKZkZQjXuWEXCD6OaF5GZZfVEKHdluh9sAKG/xDTxVW1UpSu/+CtdPMTECmPzbB4MGkxpWRr3XX81vWiMcOXMEq1iqCjGWF8Lr7zbAtlPu9xhn5ixBNjvyqrQbA1Q9NeTKMsqhP1NZRx4Xm0/vLdGCau/djc0BJmIA93zG0d4tAxpPhpq7Tty4KViGchhf5MQ6domzBdwrrYq55Ti5BCLpUX8T7dwoTneMBP2T/mhA2dgPvZf3eAdf0RG4+qr+9Zo/+rm30sQ8udtlNhY9qd/Lef3xCeIe9+w0iOw5o/XdZP9DEsPfHc9X+t91xnVS0+tQidtsPz1oLmBIbPxe5y3c/fIb4NIM6Z0f0BIM9D2gT3RDkgcgTNf5kWoYkj3BYVsuYkj5CIpIHUC+Hc2MHKANN2l/DoAO20U5HgBSB7DvwtukAfJwJ5bOAZCpA3ThXuidA6D3zWT7A5h9M9kBh0F5qMMaZwHku6biAwDkrpnsAIAu3NnbcwD0rqn4iBPd2Z6Z7Igz9WLPTHYEQLVnJjsCoA12+vkkgG7PTHYEAOyZyY4AwDCk077ZQ7AubYBqx0x2CEC7YyY7BECzKm0A2DGTHXM9D+eJA4j9MtkxAHK/THYMQLtfJjsGQO+XyY4BgP0y2UGXhHH5uA7H3bjlBNIBsFrjPT6Cz9cfVK1OZQfsGe/VBSWoPCRiQkbLfDWUjxf6dJCID6DyYqF8JtBoIBknhraaleeikr+/BOpMAGjdLLi7pmQ/zXcDAHcdFZhhoNsuCYAACIAACIAACIAACIAACIAACIAACIAACIAACIAACIAACIAACIAACIAACIAA/ncA/wGK1mawyZdTfgAAAABJRU5ErkJggg==";
const ICON512 = "iVBORw0KGgoAAAANSUhEUgAAAgAAAAIACAMAAADDpiTIAAAASFBMVEX08OX07+X07+T07+Pz7+Tg18y1raPYoaXJoUq0oXmskXWObGC9V2m5VlO5WFJiV098SUq0PlW0PlSDPkeWLDsxJSEbFBAaFBDWheAlAAARB0lEQVR42u2d23ajOBBFM2BBWthRgi34/z8dwDcuAuMEbKTa56V7pjvpLJ8tqaoklT5KJFoffAQAgAAAAQACAAQACAAQACAAQACAAAABAAIABAAIABAAIABAAIAAAAEAAgAEAAgAEAAgAEAAgAAAAQACAAQACAAQACAAQACAAAABAAIABAAIABAAIABAAIAAAAEAAgAEAAgAEAAgAEAAgAAAAQACAAQACAAQACAAQACAAAABAAIABAAIABAAIABAAIAAAAEAAgAEAAgAEAAgAEAAgAAAAQACAAQACAAQACAAQACAAAABAAIABAAAwEcAAAgAEAAgAEAAgAAAAQACAAQACAAQACAAQACAAAABAAIABAAIABAAIABAAIAAQLKMAQCJKmwlY62OEgCQYbeplWWZ1jq5SUWRAoBgTT9b3ja8KxVHlSwAhOb6hOcd/6NGBgACsT2bZftFOtl9RM0MoAHAX+Ob4T7L72r1b6KAOvirJ/0kukoBgJcj/uE8r/XZc2sLx/fQNwBiCwC+6Gz8A9dHPe8ouwHgexDwIWWyn3K+GewzbL/L3AHIAGDbg348urv4/qvvewcgAQDfBv0fjL9JhRIFfoQ56vWI8382/qoklCjwI7hhv7LzgzTA8yjwI/Bh31hfLP/vZaFEgR9BDHv9OueHaUACAO8b984pv/J+ResHaYACgM14v/Kwb8878T0KLADg5ZP+cL1/xbB354F+R4EfAXifLRzhP5kHAsALzR+M+2rKf89P08oDNQC8YsXXb57zx/PABABWNr8/67/Z+34eqABgvWm/P+tvwfs+AF6fC9wyANUKb/vmb2deisKIArcMQJ1pxUpdo73iZadGmpNAxexCAACsm2p//KeSl4z9er1ppff1v1rMKgRoAFgt1d7d6m3Z2u7rlqV3CEYZSMJIA7YOwIs+5cI43L8woO2jn04BgN8AFNmo/c3kk5jpSpDPuwH+ALDeMDOT9p/pM1OVIJ/zQH8AWGuY2SSao8ROFAIMAJTrltvXG2Yzhv9lBrIAUL6t3L7Wp1xkcTRXerwSlAGAnwAUSTRfveO/NgoiD9wyAKZrQPau5d9NYAEALwZg8XqbVU/53ycwDqIQ4BEAyZv97wOggigEbBkAuyoAI/7HzdUxfWkAMxWEqCAKAVsGoIhWrAQ54z+l76X/weaAKsbLFABQrnzydul51uW/yor+DkHSOv1tJupUBgDWB2DRYaYH9u+ywpkoxCP+A0D54lqw41Mursc3LrJzz4dnj0u9NwTqlSB2/LEOohLkEwCdT9lWhzdcYdxOnc+OTZJgBhGeLiabChUPJhENAOX6mwHJpIXDsxx67FzXIAH41WmTLIhK0KYByEYBMDNL+HFNwaOZJdqZEgA8qATd80AbP1PAUT1/+1/9O/8B4OWVoHsakD1Zw0uKiYklNn/HUwHAynewu2lA8iQA3SBNL+I/ALy+EJCN/P8nt3L1MpuMbQB2APCKPDD59QzQmQLMMjsMnW9TAMAr80D9NABtnws1XuD/LQAWAF6QB+6KX2UBg4FuRg/6AcCm88DfpwG9mf56ElCZEgB8ygPNwMLfHecqm22+XWJLANj0T1eo0VDOJmrX3ByunnHS59ec6jYSyp0gDJd6a//aZ8BEIWwHbrxBRPL8oaBLv9jdVC1w+fUJAF6SBjxxJqRpKaX+HuoBwJbSgGeX2sJWp/v0Sq0lAOANaYDZ6s8GAK/ZDdAAIKxNnIpedEccALxIA7b0PAcAvCMKNBv90QCgfE0tMAMAWQD0a4EJAAjrFZxEL2kUU/6xSAUA8oIAzWbQO0pB2TbnJgB4VSkoAQBh7wVsNggAAOFBgIpCaBGyfQBstNHtAMWxcNGVgE5wwsWQcLYDqpMk39/VGbPs+3vy1QgbcTcwvDMB1TGiz47GX6owAPCqIOBViWB1fujTocw9DwDAu9YAVaz0ZsTnqFyHyrKIDiFvSgSz4xr6nNTh1Fca0SPoTWtA+rO8vj4f6CvvfUUa0SXsXefCFrf/8DlDPQIUALxtDdi/evhfloFxAOgU6vMaMNP/ahlof1Uc0Sz6bXnAe/zvELCPItrFB7EGHD6f0MENAA9G+LsG5M6RftZUJJgCQBhrgMP8w00OBpwA8GhU+eL9gP1aAUDL/QsDI2FAIFmgLwD094TTdRaAgf0OAsLKAn0BoN8oQK0yAbj8HyDwFVQW6A0A/TBwv0IGMOJ/n4A8pCzQGwD6YWC6/AQw6n+PgK+QkgB/AOiFgfF+6Qhgwv8eASElAf4AsEYY2LH1MKn+FBBKEuAPAP1qoFq4BvA1DUB/Cog32rQgYADsbvEwcL7/3SkgoBjQIwD6mWC66ArwEIDOXw4nBvQJgF4m+Pcw8Gt2BNCbAr7CiQF9AmDxTHB6Ajge89EpIJg6oF8AmIXDwAkA8uYouD2OALCP1z+lDAAPp4D9cgD0R//tYYIRAIIJAfwCYNkpIB8H4D6mj84gIJwQwC8Alp0CDqMAtBb1wglAOCGAZwCYJcPAcQDai/rRBUA4IYBnAPSmgAeZ4P6spwHIO8nnIwD8DgF8A6BXCxiZAvY6Ver+N2Ol0nQ/PwZ4DgADAJuaAvapcj8nFKt0bhbgXALaWUAoGwEeAjA9BezTybek0pl1gHYQmD8AwPMVwDsA+g//7jtj/9EDsvt5ABwLxwrQAuBfMEmghwBY5R7UezXjIbl05l6AqxDkLgP4vgL4B0AvFYwPF/tnvR6Yzt0NPNpzyxB3IVCFswJ4CECRDDydaX9/CcinDgTVPSPGzgOocFYADwHoxYG1qcod9V8Vj2WNvz0R9C8OZgXwEYBeHJh2N+eb4lyV9u87FaG0KgwovdCZwFYQ4P0K4CUA3Tgw3qe9dH+//KHArxEADAC8Pw5M0/bYX/9eQCsG8HwfwFsAevXAKwBxuv/T1cCZN4NaxSZdAsAGFgGV/s7+390NTIPZCfYYgP4iUBUB0/0S7QG+Ht8OPo9/Vf/qfwjoLQDdRUAt2B+gh8CgRUQz96h/zUxgAGAji0D6sg4hzTZAfEYhgBDQXwBKEy9zR2CiR5DrT87cpU0wkJUAsJVykHpRl7DLceDzFGABoNzMdeH0JQQcrimAqv/rGwC2Ewb85aLYbAIOtwshMQBsLQxI1+8VeWjtOqjPfyGEgH4D0A0D9NLdIh09IlsHTeMgIgDPAegcDfjbbeGvOW2C0yDeCAkIgG4YkK7ZMvjQ6w24s82JIQB4dxiwW2gRmJ4EDoP+0Lpy//vzk93ALQWCf24ZcXAy8HUYNgdVtjRhlAJ8B6DTO+rvjaPyfv3v68vZIL4qAtrmOTEA2FQguEz7yMOlW/zX6BsxzS5A86YgAGyKgHi5lyTy6mW47q2j/n3A5pVJANhWKqCW9D8fmwDO5wDCCAICAKBDQLqW//teCngJAgAgSAKG/v8ML4MUk4+LA8BLk0H11zBg3+4mcRr635oAkjA2AYICoE2Aeo6A5s5Iq8afNsO/FwC2J4BQNgHCAqBdEFLPeO+4QOryPw3oNmCYALQJSOeZP3KdPHYEAK3GkK2DgNZ8fxsA2OC2QPrQ/almAvvB+G9NALvWApCFUAkKB4BWHBDrnzwftf9RI5FDf/y3J4D2iAeAzWaDVSowHMZzugjVc/zA/1YE2LkKAgAbJ8AxCaQPm0ioQz7+RcoCgCcEqL0jlus+9NHrJpE20sO1474AxN2QDwA2SEByTwbzYT0ndXUPrJpJnFP/k6MA1PmiXsgfxMngwABo7Q1eCDi1h3QauXpJtOx3+H+fAPrHAG2VB7IXsDkCdJ+AFgOdVhL7n777zrBBhVkCDhaAammObwT0rb2O5rP7ed5135k4pO4AEAB8KAikPz2D87qhXNVJIh96P+L/PnD/gwTgngyon4HP+eE0Ilfp6NaBMB7WfA3bwdtPBhwEPOP/bQFw+F+EcT0wTACqUDB+koCfKf9dW4CcCvYjEJhHgHvnYL+b2ALmXoAny0B1QCT/nf+5mroH2BwK5maQBxWB+ohQ/rz9P6dkyn8bSIeAgAG4LQPNIbH8Sft/jtc7R7oYBYDLoX4sA+eDos7Uf/TYwPF6xEiPTPPWZJ+kgZtfBrLd5ajnj4OB8VMjub3WEqb6ANAmzp+iUPuUWH7WxJmx09X/OAv98wkegGoSiJ+9NHYsLpuK4fsvAIBrJDD/vkD1ZNQ5gdiZEgDCiQTieR1EcnttOqAE+C8DgOskkOSP/T/Z6x2DUPf/RAJwqQkk36fH0//lhkEiwn85AJyDQWXs6cH0f84bYl2UABDiOqALexxbCU7FzX8j5UORBEB1o181S3txdE0D+fHmv4zlXx4A9TqgquS+Mno4DZzsrW6UyPFfGgCVw9VRkeTc5vM0GP6N/7tM0uchDoA6FIh32dnuGwMne6sbSxr+MgFoELgWeRoGLsO/9l9M9C8agCrVT+5O26O97RspI+2TEApAjUDH7MJWG4CxtiUACEKgXu6L6mCHTqqOIdXz4kbgpyAYgDoj0PZ+91va6g8ANQLZvaeESP+lA9B+g9YCgERpAJAtM9b/AwCERAGhtgAFgHkq4tAeggOA56ScPQABQF4aAAAydXt2TAGA7DRgBwDC0wALACLTgB0AkAbIrQQBwD0NyABAdhoAAMLTAA0AstOABABkR4EKAGRHgQBQCj8TYgFAdhoAAMLTAI6FC08DAEB4GpABgOw0QAOA7DQgAQDZUaACAAAAAIlpQCz3eiAAtNMACwCy0wADALLTAAAQHgVmACC7GKwBoBR9QzQBANlpAAAITwMUAJSiz4QIrAQBQCcNoFGk8DTAAIDsG6IAIDwKzABANgAaAGSnAQkAyE4DAEB4GqAAoBRdDJZXCQKAbhRoAaAUfSaEN4OEpwEAIDwNyABAdhqgAUB2GpAAgOw0AACEpwEKAGRHgTsAEJ4GWAAoRR8NBwDhaYABANlpQAYAstMAABAeBWoAKEUXgxMAkJ0GKACQnQYAgPQ0wAJAKfpMCAAITwMMAMhOAwBA+A3RDABkR4EaAGQDkACA7DRAAYDsNAAAhKcBwq4HAkDZLwZbAJAdBRoAKEWfCQEA4WlABgCy0wANALLTgAQAZKcBACA8DVAAIDsNkFUJAoBhFGgBQDYABgBK0UfDAUB4GpABgOw0QAOA7DQgAQDZUSAAlLKLwQoAZKcBoipBAOBIAywAyE4DRgsBhbXGmCzTOmmkOtKmAIAyhDMhpud65bmu3b68LedQnGSmYAYIIgo0xt5+V/mu4uiBdt6aDwCjDGQzjPd75AOA2/p6zEfzpLw3HwA63uuZo74e+FXAZ8kCgvI+mqtdEoz5AFAW9Wo/2/s4jFkfAO4DP5bsvWQAnjK/9t5SCQzJ/PmBvg7Ye4kA1Gt+PHvKtwV7AWEN/TkBX2W9FmG9MADs46F/nvALOoQEOPFPr/oqSeQ5LwaACfcr46sxb2wpWB+hu++Y+FUz4qUOeUEAdMZ+Fdtdxju+iwCgdv/seWW6sRarhQGA5SwBCAAQACAAQACAAAABAAIABAAIABAAIABAAAAAfAQAgAAAAQACAAQACAAQACAAQACAAAABAAIABAAIABAAIABAAIAAAAEAAgAEAAgAEAAgAEAAgAAAAQACAAQACAAQACAAQACAAAABAAIABAAIABAAIABAAIAAAAEAAgAEAAgAEAAgAEAAgAAAAQACAAQACAAQACAAQACAAAABAAIABAAIABAAIABAAIAAAAEAAgAEAAgAEAAgAEAAgAAAAQACAAQACAAQACAAQACAAAABAAIABAAAwEcAAAgAEAAgAEAAgAAAAQACAAQACAAQACAAQOHqf12AhGkIv4akAAAAAElFTkSuQmCC";
const SW_JS = "self.addEventListener('install',function(){self.skipWaiting()});self.addEventListener('activate',function(e){e.waitUntil(self.clients.claim())});self.addEventListener('fetch',function(e){var u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;if(u.pathname==='/'||u.pathname==='/cache'||u.pathname==='/cellar'){e.respondWith(fetch(e.request).then(function(r){if(r.ok){var c=r.clone();caches.open('winer1').then(function(x){x.put(e.request,c)})}return r}).catch(function(){return caches.match(e.request)}))}});";

const MODELS = {
  scout: { id: "@cf/meta/llama-4-scout-17b-16e-instruct", extra: {} },
  gemma: { id: "@cf/google/gemma-4-26b-a4b-it", extra: { chat_template_kwargs: { enable_thinking: false } } },
  qwen: { id: "@cf/qwen/qwen3.8-27b", extra: { chat_template_kwargs: { enable_thinking: false } } },
};
const DEFAULT_MODEL = "gemma";

const PROMPT = `You are reading a wine bottle label. Extract what is printed on it.
Return ONLY a JSON object, no other text:
{"winery": "...", "wine_name": "...", "vintage": 2019 or null, "region": "...", "grape": "...", "other_text": "..."}
- winery: the producer / estate / chateau name.
- wine_name: the specific wine or cuvee name (e.g. "Signature", "One Point Five"), plus grape if it is part of the name.
- vintage: 4-digit year only if clearly printed, else null.
- region: appellation or region if printed (e.g. "Napa Valley", "Pauillac").
- other_text: any other prominent words, comma separated.
Use null for anything not visible. Do not guess.`;

function parseJson(text) {
  if (!text) return null;
  if (typeof text === "object") return text;
  const t = String(text).replace(/<think>[\s\S]*?<\/think>/g, "");
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}
async function readLabel(env, modelKey, imageUrl) {
  const m = MODELS[modelKey] || MODELS[DEFAULT_MODEL];
  const t0 = Date.now();
  const out = await env.AI.run(m.id, {
    messages: [{ role: "user", content: [{ type: "text", text: PROMPT }, { type: "image_url", image_url: { url: imageUrl } }] }],
    max_tokens: 300, temperature: 0, ...m.extra,
  });
  const ms = Date.now() - t0;
  const raw = out?.response ?? out?.choices?.[0]?.message?.content ?? out;
  const read = parseJson(raw);
  return { model: modelKey, ms, read, raw: read ? undefined : String(typeof raw === "string" ? raw : JSON.stringify(raw)).slice(0, 300) };
}

// ---------------- pass 2: Vivino community data ----------------
// Vivino lookups are off unless VIVINO=1. Vivino has no public API; read its terms before turning this on.
// Vivino may refuse this honest browser ID; VIVINO_UA overrides it (your choice, see README).
const UA = { "User-Agent": "Winer/1.0 (self-hosted personal wine app)", "Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" };
const vivinoOn = (env) => env.VIVINO === "1";
const UA_DEFAULT = UA["User-Agent"];
function setUA(env) { UA["User-Agent"] = env.VIVINO_UA || UA_DEFAULT; }
function grab(html, re) { const m = html.match(re); return m ? m[1] : null; }
function vivinoParse(html) {
  let name = null, avg = null, count = null;
  let i = html.indexOf('application/ld+json');
  while (i >= 0 && avg == null) {
    const s = html.indexOf(">", i) + 1, e = html.indexOf("</script>", s);
    try {
      let ld = JSON.parse(html.slice(s, e)); if (!Array.isArray(ld)) ld = [ld];
      for (const o of ld) if (o && o.aggregateRating) { name = o.name || name; avg = parseFloat(o.aggregateRating.ratingValue); count = parseInt(o.aggregateRating.ratingCount || o.aggregateRating.reviewCount || 0); }
    } catch {}
    i = html.indexOf('application/ld+json', e);
  }
  const st = grab(html, /"structure":(\{[^{}]*\})/);
  let structure = null; try { structure = st ? JSON.parse(st) : null; } catch {}
  const foods = [...new Set((html.match(/"food[s]?":\[[^\]]*\]/) || [""])[0].match(/"name":"([^"]+)"/g) || [])].map((x) => x.slice(8, -1)).slice(0, 8);
  const grapes = [...new Set((html.match(/"grapes":\[[^\]]*\]/) || [""])[0].match(/"name":"([^"]+)"/g) || [])].map((x) => x.slice(8, -1)).slice(0, 5);
  return { name, avg, count, tannin: structure && structure.tannin != null ? structure.tannin : null, body: structure && structure.intensity != null ? structure.intensity : null, foods, grapes };
}
async function vivino(url, q, year) {
  const t0 = Date.now();
  let target = url, via = "url";
  if (target) { let h = ""; try { const t = new URL(target); h = t.protocol === "https:" ? t.hostname : ""; } catch (_) {} if (h !== "vivino.com" && !h.endsWith(".vivino.com")) return { found: false, error: "only vivino.com links" }; }
  if (!target && q) {
    via = "search";
    const r = await fetch("https://www.vivino.com/search/wines?q=" + encodeURIComponent(q), { headers: UA });
    const html = await r.text();
    const m = html.match(/href="(\/(?:[a-z]{2}\/)?[^"\/]+\/w\/\d+)[^"]*"/);
    if (!m) return { found: false, via, status: r.status, ms: Date.now() - t0 };
    target = "https://www.vivino.com" + m[1];
  }
  if (!target) return { found: false };
  let r = await fetch(target, { headers: UA, redirect: "follow" });
  let final = r.url || target;
  if (year && /\/w\/\d+/.test(final)) {
    const want = final.replace(/\?.*$/, "") + "?year=" + year;
    if (want !== final) { r = await fetch(want, { headers: UA }); final = want; }
  }
  const html = await r.text();
  const p = vivinoParse(html);
  return { found: p.avg != null, via, status: r.status, url: final, ...p, ms: Date.now() - t0 };
}

// ---------------- pass 2: written fields (free Cloudflare text model) ----------------
const OCC = ["Restaurant dinner", "Bar / wine bar", "Home dinner", "After-dinner / gaming", "Celebration / BBQ"];
const DRINK = "wine";
const EDIT_FIELDS = { region: "text", country: "text", regional_wine_style: "text" };

// ---------- personal settings: PROFILE variable (JSON), see README ----------
const PROFILE_DEFAULTS = { name: "the user", average: null, loved: 3.8, taste: "", avoid: "", avoid_words: "", region_avg: {}, display_only: "" };
let PROFILE_CACHE = null;
function profile(env) {
  const raw = env.PROFILE;
  if (PROFILE_CACHE && PROFILE_CACHE.raw === raw) return PROFILE_CACHE.p;
  let p = {};
  try { p = raw ? (typeof raw === "string" ? JSON.parse(raw) : raw) : {}; } catch (e) { p = {}; }
  p = Object.assign({}, PROFILE_DEFAULTS, p);
  PROFILE_CACHE = { raw, p };
  return p;
}
function bannedRe(P) { try { return P.avoid_words ? new RegExp("\\b(" + P.avoid_words + ")\\b", "i") : null; } catch (e) { return null; } }
function scaleNote(P) { return P.average ? "their average is " + P.average + "; " + P.loved + "+ means they loved it" : P.loved + "+ means they loved it"; }
function withProfile(page, P, keys, extra) {
  const c = {}; keys.forEach((k) => (c[k] = P[k]));
  return page.replace("<head>", "<head><script>var PROFILE=" + JSON.stringify(c).replace(/</g, "\\x3c") + ";" + (extra || "") + "</script>");
}
// ---------- optional vintage chart: VINTAGE_CHART variable (JSON), see README ----------
let VC_CACHE = null;
function vintageChart(env) {
  const raw = env.VINTAGE_CHART;
  if (VC_CACHE && VC_CACHE.raw === raw) return VC_CACHE.s;
  let v = {};
  try { v = raw ? (typeof raw === "string" ? JSON.parse(raw) : raw) : {}; } catch (e) { v = {}; }
  if (!v || typeof v !== "object" || Array.isArray(v)) v = {};
  const s = "var VINTAGE_CHART=" + JSON.stringify(v).replace(/</g, "\\x3c") + ";";
  VC_CACHE = { raw, s };
  return s;
}
const WRITE_PROMPT = (w, P) => `You are a sommelier writing a short wine card for ${P.name}. Reply with ONLY a JSON object.
Wine: ${w.winery} ${w.wine_name}${w.vintage ? " " + w.vintage : ""}. Region: ${w.region || "unknown"}. Grape/style: ${w.variety || "unknown"}.${w.grapes ? " Grapes: " + w.grapes + "." : ""}
${P.name}'s predicted score for this wine: ${w.score}/5. Match the tone to that score: 4.0+ = enthusiastic, 3.0-3.9 = measured and honest, under 3.0 = cautious.
Describe this wine on its own terms: do not compare it to other regions or wines, and do not claim it fits their palate unless the score is 4.0+.
${P.taste ? "For context only, their taste: " + P.taste + "\n" : ""}${P.avoid ? P.avoid + "\n" : ""}JSON keys:
"summary": one punchy verdict sentence tailored to ${P.name}'s palate, 14 words max,
"drink_now": "Yes" or "No",
"drink_advice": 1-2 sentences on how long after opening it shows best,
"tasting_note": 2-3 sentence first-person note in ${P.name}'s voice describing what to expect`;
const WRITE_MODELS = {
  gemma: { id: "@cf/google/gemma-4-26b-a4b-it", extra: { chat_template_kwargs: { enable_thinking: false } } },
  glm: { id: "@cf/zai-org/glm-4.7-flash", extra: { chat_template_kwargs: { enable_thinking: false } } },
  qwen30: { id: "@cf/qwen/qwen3-30b-a3b-fp8", extra: { chat_template_kwargs: { enable_thinking: false } } },
};
async function writeCard(env, w, wm) {
  const t0 = Date.now();
  const m = WRITE_MODELS[wm] || WRITE_MODELS.gemma, P = profile(env), BANNED = bannedRe(P);
  const out = await env.AI.run(m.id, {
    messages: [{ role: "user", content: WRITE_PROMPT(w, P) }], max_tokens: 320, temperature: 0.3, ...m.extra,
  });
  const raw = out?.response ?? out?.choices?.[0]?.message?.content ?? out;
  const j = parseJson(raw);
  if (!j) return { error: "no JSON", raw: String(raw).slice(0, 200), ms: Date.now() - t0 };
  const clean = (s) => (BANNED && BANNED.test(String(s || "")) ? "" : String(s || ""));
  return { ms: Date.now() - t0, model: wm || "gemma", summary: clean(j.summary), drink_now: j.drink_now === "No" ? "No" : "Yes", drink_advice: clean(j.drink_advice), tasting_note: clean(j.tasting_note) };
}

const MENU_PROMPT = `You are reading a restaurant wine list (or one page of it). List every wine on it, one per line, in this exact format:
producer | wine | vintage | region | grape | glass price | bottle price
Use - for anything not shown. Prices as plain numbers. If only a grape is given, put it in the wine field.
List each wine once (merge glass and bottle prices). Do not invent wines. Skip beer, cocktails, spirits and non-wine items.
Output only the lines, nothing else.`;
function parseMenuLines(text) {
  const num = (s) => { const m = String(s || "").replace(/,/g, "").match(/\d+(\.\d+)?/); return m ? Number(m[0]) : null; };
  const val = (s) => { s = String(s || "").trim(); return !s || s === "-" || /^(n\/a|null|none)$/i.test(s) ? null : s; };
  const out = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    if (line.indexOf("|") < 0) continue;
    const c = line.replace(/^[\s*\-\d.)]+(?=\S)/, "").split("|");
    if (c.length < 3 || /^\s*producer\s*$/i.test(c[0])) continue;
    const v = num(c[2]);
    const it = { producer: val(c[0]), wine: val(c[1]), vintage: v && v > 1900 && v < 2100 ? v : null, region: val(c[3]), grape: val(c[4]), price_glass: num(val(c[5])), price_bottle: num(val(c[6])) };
    if (it.producer || it.wine) out.push(it);
  }
  return out;
}
async function readMenu(env, modelKey, imageUrl) {
  const m = MODELS[modelKey] || MODELS[DEFAULT_MODEL];
  const t0 = Date.now();
  const out = await env.AI.run(m.id, {
    messages: [{ role: "user", content: [{ type: "text", text: MENU_PROMPT }, { type: "image_url", image_url: { url: imageUrl } }] }],
    max_tokens: 2500, temperature: 0, ...m.extra,
  });
  const raw = out?.response ?? out?.choices?.[0]?.message?.content ?? out;
  let items = parseMenuLines(typeof raw === "string" ? raw : "");
  if (!items.length) { const j = parseJson(raw); items = j && Array.isArray(j.items) ? j.items : []; }
  items = items.length ? items.slice(0, 80) : null;
  return { model: modelKey, ms: Date.now() - t0, items, raw: items ? undefined : String(typeof raw === "string" ? raw : JSON.stringify(raw)).slice(0, 300) };
}

const SNAP_PROMPT = `Look at this photo. It is either ONE wine bottle label, SEVERAL bottles (e.g. a shelf or table), or a wine LIST / menu.
First line, exactly one of: KIND: label   or   KIND: bottles   or   KIND: list
Then one line per wine, in this exact format:
producer | wine | vintage | region | grape | glass price | bottle price | other text
- producer: winery / estate / chateau. wine: the cuvee or wine name (plus grape if it is part of the name); if only a grape is given, put it here.
- vintage: 4-digit year only if clearly printed. Prices as plain numbers (lists only). other text: other prominent words on a label, comma separated.
Use - for anything not shown. Do not guess or invent. For lists: each wine once (merge glass and bottle prices); skip beer, cocktails, spirits.
Output only these lines.`;
async function readSnap(env, modelKey, imageUrl) {
  const m = MODELS[modelKey] || MODELS[DEFAULT_MODEL];
  const t0 = Date.now();
  const out = await env.AI.run(m.id, {
    messages: [{ role: "user", content: [{ type: "text", text: SNAP_PROMPT }, { type: "image_url", image_url: { url: imageUrl } }] }],
    max_tokens: 2500, temperature: 0, ...m.extra,
  });
  const raw = out?.response ?? out?.choices?.[0]?.message?.content ?? out;
  const text = typeof raw === "string" ? raw : "";
  const km = text.match(/KIND:\s*(label|bottles|list)/i);
  const items = parseMenuLines(text).slice(0, 80);
  for (const line of text.split(/\r?\n/)) { // attach "other text" (8th column) for label matching
    const c = line.split("|"); if (c.length >= 8) { const it = items.find((x) => x.producer && c[0].indexOf(x.producer) >= 0); if (it) it.other_text = c[7].trim() === "-" ? null : c[7].trim(); }
  }
  const kind = km ? km[1].toLowerCase() : (items.length > 1 ? "list" : "label");
  return { model: modelKey, ms: Date.now() - t0, kind, items: items.length ? items : null, raw: items.length ? undefined : text.slice(0, 300) };
}

// ---- Optional (CHAT_COPY=1): keep JSON copies of the list in R2 (cache/wine_list.json + cache/cellar.json) for outside tools ----
async function dbSnapshot(env) {
  if (env.CHAT_COPY !== "1") return { skipped: "CHAT_COPY is off" };
  const w = (await env.DB.prepare("SELECT " + WCOLS.join(", ") + " FROM wines ORDER BY (your_rating IS NULL), your_rating DESC, id").all()).results;
  const rows = (await env.DB.prepare("SELECT * FROM cellar ORDER BY id").all()).results, m = new Map();
  for (const x of rows) {
    let e = m.get(x.wkey);
    if (!e) { e = {}; CCOLS.forEach((k) => (e[k] = x[k])); e.cellar_count = 0; e.locations = {}; m.set(x.wkey, e); }
    e.cellar_count += x.bottles; e.locations[x.location || "Cellar"] = (e.locations[x.location || "Cellar"] || 0) + x.bottles;
  }
  const meta = { httpMetadata: { contentType: "application/json", cacheControl: new Date().toISOString() } };
  await env.IMAGES.put("cache/wine_list.json", JSON.stringify(w), meta);
  await env.IMAGES.put("cache/cellar.json", JSON.stringify([...m.values()]), meta);
  return { wines: w.length, cellar: m.size };
}
// ---- Weekly backup (all tables to R2, keep newest 12) ----
async function dbBackup(env) {
  const out = { at: new Date().toISOString(), tables: {} };
  for (const t of ["wines", "cellar", "cellar_log", "wishlist", "critics", "photos", "deep", "scans"]) out.tables[t] = (await env.DB.prepare("SELECT * FROM " + t).all()).results;
  // The random part keeps backup names unguessable, even if someone makes the bucket public.
  const day = "backups/winer-" + out.at.slice(0, 10), key = day + "-" + crypto.randomUUID() + ".json";
  const keys = (await env.IMAGES.list({ prefix: "backups/winer-" })).objects.map((o) => o.key);
  await env.IMAGES.put(key, JSON.stringify(out), { httpMetadata: { contentType: "application/json" } });
  const old = keys.filter((k) => k.startsWith(day)).concat(keys.filter((k) => !k.startsWith(day)).sort().reverse().slice(11)); // replace today's earlier one; keep newest 12
  for (const k of old) await env.IMAGES.delete(k);
  return { saved: key, rows: Object.fromEntries(Object.entries(out.tables).map(([k, v]) => [k, v.length])), removed: old.length };
}
// ---- Go deeper: Claude (Anthropic API) with web search ----
async function deepDive(env, b) {
  const w = b.wine || {}, P = profile(env);
  const prompt = "You are an expert sommelier helping " + P.name + ", who rates wine on a 1-5 scale (" + scaleNote(P) + ").\n" +
    "Identify this wine precisely and research it on the web. Label as read by a quick scan: producer \"" + (w.winery || "") + "\", wine \"" + (w.wine_name || "") + "\", vintage " + (w.vintage || "unknown") + ", region \"" + (w.region || "") + "\", grape \"" + (w.grape || "") + "\"." +
    (b.image ? " A photo of the label is attached; trust the photo over the quick scan." : "") +
    "\n" + P.name + "'s context: " + String(b.ctx || "").slice(0, 2500) +
    "\nResearch the producer, exact cuvee, vintage quality, critic scores (name the critic or publication), typical US retail price, drinking window, style and pairings. Then reply with ONLY a JSON object (no markdown, no prose outside it) with keys: " +
    "winery, wine_name, vintage (number or null), region, country, grape, corrected (true if the quick scan above got the producer, wine or vintage wrong), summary (2-3 sentences), producer (1-2 sentences), vintage_notes (1 sentence), tasting_note (1-2 sentences), critics (array of {source, score}), price_usd (short range string), drinking_window (like \"2024-2032\"), pairings (array of 3-5 short strings), verdict (1-2 sentences on whether " + P.name + " will like it, based on their context), confidence (\"high\", \"medium\" or \"low\").";
  const content = [];
  if (b.image && /^data:image\/(jpeg|png|webp);base64,/.test(b.image)) { const m = b.image.match(/^data:(image\/[a-z]+);base64,(.*)$/); content.push({ type: "image", source: { type: "base64", media_type: m[1], data: m[2] } }); }
  content.push({ type: "text", text: prompt });
  const tools = [[{ type: "web_search_20260318", name: "web_search", max_uses: 5, allowed_callers: ["direct"] }], [{ type: "web_search_20250305", name: "web_search", max_uses: 5 }]];
  let r, j, err = "";
  for (const t of tools) {
    r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: 3000, tools: t, messages: [{ role: "user", content }] }) });
    j = await r.json().catch(() => ({}));
    if (r.ok) break;
    err = (j.error && j.error.message) || ("HTTP " + r.status);
    if (r.status !== 400) break;
  }
  if (!r.ok) return { error: err.slice(0, 300) };
  const blocks = j.content || [], text = blocks.filter((x) => x.type === "text").map((x) => x.text).join("\n"), sources = [];
  for (const x of blocks) if (x.type === "web_search_tool_result" && Array.isArray(x.content)) for (const s of x.content) if (s.url && sources.length < 8 && !sources.some((q) => q.url === s.url)) sources.push({ title: s.title || s.url, url: s.url });
  const a = text.indexOf("{"), z = text.lastIndexOf("}");
  let res = null; try { res = JSON.parse(text.slice(a, z + 1)); } catch (_) {}
  if (!res) return { error: "Couldn't read Claude's answer", raw: text.slice(0, 300) };
  res.sources = sources; res.model = j.model || "claude";
  return res;
}

// ---- D1 database (Winer's own wine list + cellar) ----
function nrm(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim(); }
function wk(w, n, v) { return nrm(w) + "|" + nrm(n) + "|" + (v || ""); }
const WCOLS = ["winery", "wine_name", "vintage", "country", "region", "regional_wine_style", "wine_type", "your_rating", "community_rating", "drinking_window", "wine_url", "wine_image", "your_notes", "scan_date", "scan_location"];
const CCOLS = ["winery", "wine_name", "vintage", "country", "region", "regional_wine_style", "wine_type", "community_rating", "community_ratings_count", "wine_url"];

// ---------------- Vivino tasting notes (what drinkers mention: blackberry, tobacco, ...) ----------------
async function tasteTables(DB) { await DB.batch([DB.prepare("CREATE TABLE IF NOT EXISTS vtaste (wid INTEGER PRIMARY KEY, data TEXT, at INTEGER)"), DB.prepare("CREATE TABLE IF NOT EXISTS vmap (vid INTEGER PRIMARY KEY, wid INTEGER)")]); }
async function vivWid(DB, u) {
  u = String(u || ""); let m = u.match(/\/w\/(\d+)/); if (m) return Number(m[1]);
  m = u.match(/\/wines\/(\d+)/); if (!m) return null; const vid = Number(m[1]);
  const row = await DB.prepare("SELECT wid FROM vmap WHERE vid = ?").bind(vid).first(); if (row) return row.wid || null;
  const r = await fetch("https://www.vivino.com/wines/" + vid, { headers: UA, redirect: "follow" });
  if (r.status === 429 || r.status >= 500 || r.status === 403) { try { r.body && r.body.cancel(); } catch (_) {} throw new Error("vivino " + r.status); }
  let wid = 0; const mm = String(r.url || "").match(/\/w\/(\d+)/);
  if (mm) { wid = Number(mm[1]); try { r.body && r.body.cancel(); } catch (_) {} }
  else if (r.status === 200) { const t = await r.text(); const m2 = t.match(/"wine":\{"id":(\d+)/); if (m2) wid = Number(m2[1]); }
  await DB.prepare("INSERT OR REPLACE INTO vmap(vid, wid) VALUES (?, ?)").bind(vid, wid).run(); return wid || null;
}
async function vivTaste(DB, wid, force) {
  if (!force) { const row = await DB.prepare("SELECT data FROM vtaste WHERE wid = ?").bind(wid).first(); if (row) return row.data ? JSON.parse(row.data) : null; }
  const r = await fetch("https://www.vivino.com/api/wines/" + wid + "/tastes?language=en", { headers: { ...UA, Accept: "application/json" } });
  if (!r.ok) throw new Error("vivino " + r.status);
  const t = ((await r.json()) || {}).tastes || {}, st = t.structure, g = {}, kw = [];
  (t.flavor || []).forEach((f) => { g[f.group] = (f.stats && f.stats.count) || 0; (f.primary_keywords || []).concat(f.secondary_keywords || []).forEach((k) => { if (k && k.name && k.count) kw.push([k.name, k.count, f.group]); }); });
  kw.sort((a, b) => b[1] - a[1]); const got = {}, ded = kw.filter((k) => { const n = String(k[0]).toLowerCase(); if (got[n]) return false; got[n] = 1; return true; });
  const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
  const d = st || ded.length ? { s: st ? [r2(st.acidity), r2(st.intensity), r2(st.tannin), r2(st.sweetness), st.user_structure_count || 0] : null, g, k: ded.slice(0, 20) } : null;
  await DB.prepare("INSERT OR REPLACE INTO vtaste(wid, data, at) VALUES (?, ?, ?)").bind(wid, d ? JSON.stringify(d) : null, Date.now()).run();
  return d;
}
async function tasteFill(env, n) {
  const DB = env.DB; await tasteTables(DB);
  const urls = (await DB.prepare("SELECT DISTINCT wine_url FROM wines WHERE wine_url IS NOT NULL AND wine_url <> ''").all()).results.map((r) => r.wine_url);
  const vm = new Map((await DB.prepare("SELECT vid, wid FROM vmap").all()).results.map((r) => [r.vid, r.wid]));
  const have = new Set((await DB.prepare("SELECT wid FROM vtaste").all()).results.map((r) => r.wid));
  const todo = [];
  for (const u of urls) { let m = u.match(/\/w\/(\d+)/); if (m) { if (!have.has(Number(m[1]))) todo.push(u); continue; } m = u.match(/\/wines\/(\d+)/); if (!m) continue; const v = Number(m[1]); if (!vm.has(v)) todo.push(u); else if (vm.get(v) && !have.has(vm.get(v))) todo.push(u); }
  let done = 0, err = 0, last = null;
  for (const u of todo.slice(0, n)) { try { const w = await vivWid(DB, u); if (w && !have.has(w)) { await vivTaste(DB, w, true); have.add(w); } done++; } catch (e) { err++; last = String(e.message || e); } }
  return { done, err, last, remaining: todo.length - done };
}
async function latestWine(env, k) { return await env.DB.prepare("SELECT id, source, your_notes FROM wines WHERE wkey = ? ORDER BY id DESC LIMIT 1").bind(k).first(); }
async function dbRoute(env, p, request) {
  const DB = env.DB, nc = { "content-type": "application/json", "cache-control": "no-cache" };
  const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
  if (p === "/cache") {
    const r = await DB.prepare("SELECT id, wkey, " + WCOLS.join(", ") + ", rated_at, created_at, updated_at, source FROM wines ORDER BY id").all();
    return new Response(JSON.stringify(r.results), { headers: nc });
  }
  if (p === "/cellar") {
    const r = await DB.prepare("SELECT * FROM cellar ORDER BY id").all(), m = new Map();
    for (const x of r.results) {
      let e = m.get(x.wkey);
      if (!e) { e = { wkey: x.wkey, cellar_count: 0, locs: {}, srcs: [] }; CCOLS.forEach((k) => (e[k] = x[k])); m.set(x.wkey, e); }
      e.cellar_count += x.bottles; e.locs[x.location || ""] = (e.locs[x.location || ""] || 0) + x.bottles;
      try { JSON.parse(x.received_from || "[]").forEach((s) => { if (e.srcs.indexOf(s) < 0) e.srcs.push(s); }); } catch (_) {}
    }
    return new Response(JSON.stringify([...m.values()]), { headers: nc });
  }
  if (p === "/api/tastes") {
    if (!vivinoOn(env)) return json({ v: {}, t: {}, off: true });
    try { const a = await DB.prepare("SELECT vid, wid FROM vmap WHERE wid > 0").all(), b = await DB.prepare("SELECT wid, data FROM vtaste WHERE data IS NOT NULL").all(); const v = {}; a.results.forEach((r) => (v[r.vid] = r.wid));
      return new Response('{"v":' + JSON.stringify(v) + ',"t":{' + b.results.map((r) => '"' + r.wid + '":' + r.data).join(",") + "}}", { headers: nc }); } catch (e) { return json({ v: {}, t: {} }); }
  }
  if (p === "/api/taste") { if (!vivinoOn(env)) return json({ wid: null, off: true }); await tasteTables(DB); try { const wid = await vivWid(DB, new URL(request.url).searchParams.get("url")); if (!wid) return json({ wid: null }); return json({ wid, t: await vivTaste(DB, wid, false) }); } catch (e) { return json({ error: String(e.message || e) }); } }
  if (p === "/api/tastes/fill") return !vivinoOn(env) ? json({ off: true }) : json(await tasteFill(env, Math.max(1, Math.min(20, Number(body.n) || 8))));
  if (p === "/api/backup") return json(await dbBackup(env));
  if (p === "/api/snapshot") return json(await dbSnapshot(env));
  if (p === "/api/backups") { const l = await env.IMAGES.list({ prefix: "backups/winer-" }); return json({ list: l.objects.map((o) => ({ key: o.key, size: o.size })) }); }
  if (p === "/api/photo" && body.image) {
    const m = String(body.image).match(/^data:image\/(jpeg|png|webp);base64,(.*)$/);
    if (!m) return json({ error: "bad image" }, 400);
    const id = crypto.randomUUID(), bin = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
    await env.IMAGES.put("photos/" + id + ".jpg", bin, { httpMetadata: { contentType: "image/" + m[1] } });
    await DB.prepare("INSERT INTO photos(id, wkey) VALUES (?, ?)").bind(id, body.k || null).run();
    return json({ ok: true, id });
  }
  if (p === "/api/photolink" && body.id) { await DB.prepare("UPDATE photos SET wkey = ? WHERE id = ?").bind(body.k || null, body.id).run(); return json({ ok: true }); }
  if (p === "/api/photos") { const r = await DB.prepare("SELECT id, wkey FROM photos WHERE wkey IS NOT NULL ORDER BY created_at").all(); const m = {}; r.results.forEach((x) => (m[x.wkey] = x.id)); return json({ map: m }); }
  if (p === "/photo") {
    const id = new URL(request.url).searchParams.get("id") || "";
    if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: "bad id" }, 400);
    const o = await env.IMAGES.get("photos/" + id + ".jpg");
    if (!o) return new Response("Not found", { status: 404 });
    return new Response(o.body, { headers: { "content-type": (o.httpMetadata && o.httpMetadata.contentType) || "image/jpeg", "cache-control": "private, max-age=31536000, immutable" } });
  }
  if (p === "/api/deep") {
    if (request.method !== "POST") {
      const r = await DB.prepare("SELECT data, at FROM deep WHERE wkey = ?").bind(new URL(request.url).searchParams.get("wk") || "").first();
      return json(r ? Object.assign(JSON.parse(r.data), { at: r.at }) : { none: true });
    }
    if (!body.k) return json({ error: "no wine" }, 400);
    if (!body.force) { const r = await DB.prepare("SELECT data, at FROM deep WHERE wkey = ?").bind(body.k).first(); if (r) return json(Object.assign(JSON.parse(r.data), { at: r.at })); }
    if (!env.ANTHROPIC_API_KEY) return json({ error: "no_key" });
    const res = await deepDive(env, body);
    if (res.error) return json(res);
    const at = new Date().toISOString();
    await DB.prepare("INSERT OR REPLACE INTO deep(wkey, data, at) VALUES (?,?,?)").bind(body.k, JSON.stringify(res), at).run();
    return json(Object.assign(res, { at }));
  }
  if (p === "/api/rate" && body.k) {
    const rv = Number(body.rating);
    if (!(rv >= 1 && rv <= 5)) return json({ error: "rating must be 1-5" }, 400);
    body.rating = Math.round(rv * 10) / 10;
    const row = await latestWine(env, body.k), at = new Date(body.at || Date.now()).toISOString(), note = String(body.note || "");
    if (row) {
      if (body.noteSet || note) await DB.prepare("UPDATE wines SET your_rating = ?, rated_at = ?, your_notes = ?, updated_at = datetime('now') WHERE id = ?").bind(body.rating, at, note, row.id).run();
      else await DB.prepare("UPDATE wines SET your_rating = ?, rated_at = ?, updated_at = datetime('now') WHERE id = ?").bind(body.rating, at, row.id).run();
    } else {
      await DB.prepare("INSERT INTO wines(wkey, winery, wine_name, vintage, country, region, regional_wine_style, wine_type, your_rating, your_notes, scan_date, rated_at, source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'app')")
        .bind(body.k, body.winery || "", body.wine_name || "", body.vintage || null, body.country || "", body.region || "", body.style || "", body.wine_type || "", body.rating, note, at.slice(0, 10), at).run();
    }
    return json({ ok: true });
  }
  if (p === "/api/unrate" && body.k) {
    const row = await latestWine(env, body.k);
    if (row && row.source === "app" && !row.your_notes) await DB.prepare("DELETE FROM wines WHERE id = ?").bind(row.id).run();
    else if (row) await DB.prepare("UPDATE wines SET your_rating = NULL, rated_at = NULL, updated_at = datetime('now') WHERE id = ?").bind(row.id).run();
    return json({ ok: true });
  }
  if (p === "/api/note" && body.k) {
    const row = await latestWine(env, body.k), t = String(body.t || "");
    if (row) await DB.prepare("UPDATE wines SET your_notes = ?, updated_at = datetime('now') WHERE id = ?").bind(t, row.id).run();
    else if (t && body.winery) await DB.prepare("INSERT INTO wines(wkey, winery, wine_name, vintage, your_notes, scan_date, source) VALUES (?,?,?,?,?,?,'app')").bind(body.k, body.winery, body.wine_name || "", body.vintage || null, t, new Date().toISOString().slice(0, 10)).run();
    return json({ ok: true });
  }
  if (p === "/api/cellar" && body.k) {
    const keys = [body.k].concat(body.rep || []).filter((x, i, a) => x && a.indexOf(x) === i), e = body.entry || {}, st = [];
    st.push(DB.prepare("DELETE FROM cellar WHERE wkey IN (" + keys.map(() => "?").join(",") + ")").bind(...keys));
    const src = JSON.stringify(body.srcs || []);
    for (const [loc, n] of Object.entries(body.locs || {})) if (Number(n) > 0)
      st.push(DB.prepare("INSERT INTO cellar(wkey," + CCOLS.join(",") + ",location,bottles,received_from) VALUES (?" + ",?".repeat(CCOLS.length) + ",?,?,?)").bind(body.k, ...CCOLS.map((c) => (e[c] === undefined ? null : e[c])), loc, Number(n), src));
    for (const l of body.log || []) st.push(DB.prepare("INSERT INTO cellar_log(at, action, bottles, from_loc, to_loc, received_from, wkey, winery, wine_name, vintage) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(new Date(l.t || Date.now()).toISOString(), l.act || "", l.n || 0, l.from == null ? null : l.from, l.to == null ? null : l.to, l.src || null, body.k, e.winery || "", e.wine_name || "", e.vintage || null));
    await DB.batch(st);
    return json({ ok: true });
  }
  if (p === "/api/clog") {
    const st = (body.list || []).map((l) => DB.prepare("INSERT INTO cellar_log(at, action, bottles, from_loc, to_loc, received_from, wkey, winery, wine_name, vintage) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(new Date(l.t || Date.now()).toISOString(), l.act || "", l.n || 0, l.from == null ? null : l.from, l.to == null ? null : l.to, l.src || null, wk(l.winery, l.wine_name, l.vintage), l.winery || "", l.wine_name || "", l.vintage || null));
    if (st.length) await DB.batch(st);
    return json({ ok: true });
  }
  if (p === "/api/wish") {
    if (request.method === "POST") {
      const st = [];
      if (body.remove) st.push(DB.prepare("DELETE FROM wishlist WHERE wkey = ?").bind(String(body.remove)));
      for (const w of body.add ? [body.add] : body.list || []) if (w && w.k) st.push(DB.prepare("INSERT OR REPLACE INTO wishlist(wkey, winery, wine_name, vintage, region, score, prev, price, added_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(w.k, w.winery || "", w.wine_name || "", w.vintage || null, w.region || "", w.score == null ? null : w.score, w.prev ? 1 : 0, w.price == null ? null : w.price, new Date(w.at || Date.now()).toISOString()));
      if (st.length) await DB.batch(st);
      return json({ ok: true });
    }
    const r = await DB.prepare("SELECT * FROM wishlist ORDER BY added_at DESC").all();
    return json({ list: r.results.map((w) => ({ k: w.wkey, winery: w.winery, wine_name: w.wine_name, vintage: w.vintage, region: w.region, score: w.score, prev: !!w.prev, price: w.price, at: Date.parse(w.added_at) || Date.now() })) });
  }
  if (p === "/api/scans") { // Scanned: wines read off list/menu/shelf photos (table made 2026-12-10); times = days seen
    if (request.method !== "POST") {
      try { const r = await DB.prepare("SELECT * FROM scans ORDER BY last_seen DESC, wkey").all();
        return json({ list: r.results.map((x) => { let it = null; try { it = JSON.parse(x.item || "null"); } catch (_) {} return { k: x.wkey, item: it, price_glass: x.price_glass, price_bottle: x.price_bottle, first_seen: x.first_seen, last_seen: x.last_seen, times: x.times }; }) });
      } catch (e) { return json({ list: [] }); }
    }
    if (body.action === "remove") { if (body.k) await DB.prepare("DELETE FROM scans WHERE wkey = ?").bind(String(body.k)).run(); return json({ ok: true }); }
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(body.day || "")) ? String(body.day) : new Date().toISOString().slice(0, 10), seen = new Set(), st = [];
    const num = (x) => (Number(x) > 0 ? Number(x) : null);
    for (const r of (Array.isArray(body.items) ? body.items : []).slice(0, 120)) {
      if (!r || typeof r !== "object" || !(r.producer || r.wine)) continue;
      const v = num(r.vintage), k = wk(r.producer, r.wine, v || ""); if (seen.has(k)) continue; seen.add(k);
      let item = JSON.stringify(r); if (item.length > 6000) item = null;
      st.push(DB.prepare("INSERT INTO scans (wkey, winery, wine_name, vintage, item, price_glass, price_bottle, first_seen, last_seen, times) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1) ON CONFLICT(wkey) DO UPDATE SET item = COALESCE(excluded.item, scans.item), price_glass = COALESCE(excluded.price_glass, scans.price_glass), price_bottle = COALESCE(excluded.price_bottle, scans.price_bottle), times = scans.times + (CASE WHEN scans.last_seen = excluded.last_seen THEN 0 ELSE 1 END), last_seen = excluded.last_seen")
        .bind(k, String(r.producer || "").slice(0, 200), String(r.wine || "").slice(0, 200), v, item, num(r.price_glass), num(r.price_bottle), day, day));
    }
    if (st.length) await DB.batch(st);
    return json({ ok: true, saved: st.length });
  }
  if (p === "/api/crit") {
    if (request.method === "POST" && body.k) {
      await DB.prepare("INSERT OR REPLACE INTO critics(wkey, data, checked_at) VALUES (?,?,?)").bind(body.k, JSON.stringify(body.v || null), new Date(body.t || Date.now()).toISOString()).run();
      return json({ ok: true });
    }
    const r = await DB.prepare("SELECT * FROM critics").all();
    return json({ list: r.results.map((x) => ({ k: x.wkey, t: Date.parse(x.checked_at) || 0, v: JSON.parse(x.data || "null") })) });
  }
  if (p === "/api/dish" && request.method === "POST") { // what goes with this dish: fit 1-5 for each bottle on a list
    const dish = String(body.dish || "").trim().slice(0, 200), items = (Array.isArray(body.items) ? body.items : []).slice(0, 40);
    if (!dish || !items.length) return json({ fits: [] });
    const P = profile(env), m = WRITE_MODELS.gemma;
    const prompt = P.name + " is eating: \"" + dish + "\". Rate how well each " + DRINK + " below goes with that dish, 1-5 (5 = great pairing), with a reason of 10 words max." + (P.avoid ? " " + P.avoid : "") +
      "\nReply with ONLY a JSON array, same order and same length: [{\"fit\":4,\"why\":\"...\"}]\n" + items.map((x, i) => (i + 1) + ". " + String(x.label || "").slice(0, 120) + (x.style ? " (" + String(x.style).slice(0, 80) + ")" : "")).join("\n");
    try {
      const r = await env.AI.run(m.id, { messages: [{ role: "user", content: prompt }], max_tokens: 60 * items.length + 120, temperature: 0, ...m.extra });
      const raw = String(r?.response ?? r?.choices?.[0]?.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "");
      let a = []; const am = raw.match(/\[[\s\S]*\]/); try { a = am ? JSON.parse(am[0]) : []; } catch (_) {}
      return json({ fits: items.map((_, i) => { const x = a[i] || {}, f = Math.round(Number(x.fit)); return { fit: f >= 1 && f <= 5 ? f : null, why: String(x.why || "").slice(0, 120) }; }) });
    } catch (e) { return json({ fits: [], error: String(e.message || e).slice(0, 200) }); }
  }
  if (p === "/api/field" && request.method === "POST") { // edit one detail (region, country, style...) on every row of a bottle
    const f = String(body.field || ""), kind = EDIT_FIELDS[f];
    if (!kind || !body.k) return json({ error: "bad field" }, 400);
    let v = body.value;
    if (kind === "num") { v = v === "" || v == null ? null : Math.round(Number(v) * 10) / 10; if (v != null && !(v > 0 && v < 100)) return json({ error: "bad value" }, 400); }
    else v = String(v == null ? "" : v).trim().slice(0, 80);
    const keys = [String(body.k)].concat(Array.isArray(body.rep) ? body.rep.map(String) : []).slice(0, 10);
    let n = 0;
    for (const k of keys) {
      n += (await DB.prepare("UPDATE wines SET " + f + " = ?, updated_at = datetime('now') WHERE wkey = ?").bind(v, k).run()).meta.changes || 0;
      if (CCOLS.includes(f)) n += (await DB.prepare("UPDATE cellar SET " + f + " = ?, updated_at = datetime('now') WHERE wkey = ?").bind(v, k).run()).meta.changes || 0;
    }
    return json({ ok: true, updated: n });
  }
  return json({ error: "unknown route" }, 404);
}

// Paid lookups, backups and anything that writes must be POST, so a link or image on another site can't trigger them.
const POST_ONLY = ["/critics", "/api/taste", "/api/tastes/fill", "/api/backup", "/api/snapshot"];
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });
const html = (h) => new Response(h, { headers: { "content-type": "text/html;charset=utf-8" } });

// ---- Wine-Searcher via Apify (s-r~wine-searcher-scraper): one wine or spirit by name, no offers ----
const WS_INPUT = (name) => ({ wines: [name], country: "US", include_offers: false, include_vintages: false, max_wines: 1 });
function wsCritics(it) {
  if (!it) return [];
  const out = (Array.isArray(it.critic_reviews) ? it.critic_reviews : []).map((c) => {
    const s = Number(c && c.score), b = Number(c && c.best) || 100;
    return { a: String((c && c.critic) || "").trim(), s: s > 0 ? Math.round((s / b) * 100) : 0 };
  }).filter((c) => c.a && c.s && !/cellartracker|vivino/i.test(c.a));
  if (!out.length && Number(it.critic_score) > 0) out.push({ a: "Wine-Searcher critic average", s: Math.round(Number(it.critic_score)) });
  return out;
}
export default {
  async scheduled(event, env, ctx) { setUA(env); ctx.waitUntil((async () => { await dbSnapshot(env); if (new Date().getUTCDay() === 0) await dbBackup(env); if (vivinoOn(env)) await tasteFill(env, 10).catch(() => {}); })()); },
  async fetch(request, env) { setUA(env); return withSec(await handle(request, env)); },
};
async function handle(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/manifest.webmanifest") return new Response(JSON.stringify({ name: "Winer", short_name: "Winer", description: "Drink discerningly.", start_url: "/", scope: "/", display: "standalone", orientation: "portrait", background_color: "#1a1410", theme_color: "#1a1410", icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" }] }), { headers: { "content-type": "application/manifest+json" } });
    if (url.pathname === "/icon-192.png" || url.pathname === "/icon-512.png") return new Response(Uint8Array.from(atob(url.pathname === "/icon-192.png" ? ICON192 : ICON512), (c) => c.charCodeAt(0)), { headers: { "content-type": "image/png", "cache-control": "public, max-age=604800" } });
    if (url.pathname === "/sw.js") return new Response(SW_JS, { headers: { "content-type": "application/javascript", "cache-control": "no-cache" } });
    if (!(await who(request, env))) return new Response("Locked. Sign in through Cloudflare Access. (Owner: ACCESS_TEAM, ACCESS_AUD and ALLOWED_EMAIL must all be set.)", { status: 403 });
    if (!fromThisSite(request, url)) return json({ error: "cross-site request refused" }, 403);
    const p = url.pathname;
    if (POST_ONLY.includes(p) && request.method !== "POST") return json({ error: "use POST" }, 405);
    try {
      if (p === "/" || p === "/app") return html(withProfile(APP_HTML, profile(env), ["region_avg", "display_only"], vintageChart(env)));
      if (env.DB && (p === "/cache" || p === "/cellar" || p === "/photo" || p.startsWith("/api/"))) { const res = await dbRoute(env, p, request); if (request.method === "POST" && /^\/api\/(rate|unrate|note|cellar)$/.test(p)) await dbSnapshot(env).catch(() => {}); return res; }
      if (p === "/snap" && request.method === "POST") {
        const body = await request.json();
        return json(await readSnap(env, body.model, body.image));
      }
      if (p === "/parse" && request.method === "POST") {
        const b = await request.json().catch(() => ({}));
        const text = String(b.text || "").slice(0, 200);
        if (!text) return json({ error: "no text" }, 400);
        const prompt = 'Parse this wine description into JSON with keys "producer", "wine", "vintage", "region", "grape". "producer" is the winery or estate (use its usual full name), "wine" is the cuvee or wine name without the producer or vintage (use the grape if no cuvee is named), "vintage" is a 4-digit year number or null, "region" and "grape" are your best knowledge or "". Reply with the JSON object only.\nText: ' + text;
        try {
          const r = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", { messages: [{ role: "user", content: prompt }], max_tokens: 200, temperature: 0 });
          let j = r && r.response;
          if (typeof j === "string") { const m = j.match(/\{[\s\S]*\}/); j = m ? JSON.parse(m[0]) : null; }
          return json(j ? { item: j } : { error: "unparsed" });
        } catch (e) { return json({ error: String(e) }); }
      }
      if (p === "/menu" && request.method === "POST") {
        const body = await request.json();
        return json(await readMenu(env, body.model, body.image));
      }
      if (p === "/read" && request.method === "POST") {
        const body = await request.json(); // { image: dataURI or https URL, model }
        return json(await readLabel(env, body.model, body.image));
      }
      if (p === "/img") { // image pass-through (CORS) for list photos; extra hosts via IMG_HOSTS
        const u = new URL(url.searchParams.get("url"));
        const hosts = ["images.vivino.com"].concat(String(env.IMG_HOSTS || "").split(",").map((s) => s.trim()).filter(Boolean));
        if (u.protocol !== "https:" || !hosts.includes(u.hostname)) return json({ error: "host not allowed" }, 400);
        // Label photos from an upload address that shares this app's storage: read them straight from the bucket
        // (Cloudflare won't let one workers.dev app fetch another's address).
        const lk = u.hostname !== "images.vivino.com" && /^\/image\/(wine-labels\/[\w.-]+)$/.exec(u.pathname);
        const imgType = (ct) => { ct = String(ct || "").split(";")[0].trim().toLowerCase(); return /^image\/(jpeg|png|webp|gif|avif)$/.test(ct) ? ct : null; };
        if (lk) { const o = await env.IMAGES.get(lk[1]); if (o) return new Response(o.body, { headers: { "content-type": imgType(o.httpMetadata && o.httpMetadata.contentType) || "image/jpeg", "cache-control": "private, max-age=86400" } }); }
        const r = await fetch(u.toString());
        let fin = null; try { fin = new URL(r.url || u.toString()); } catch (_) {}
        // Always send it as a plain photo type, so a web page can never run here even if a listed site sends one.
        const ct = imgType(r.headers.get("content-type")) || "image/jpeg";
        const why = !r.ok ? "status " + r.status : !fin || fin.protocol !== "https:" || !hosts.includes(fin.hostname) ? "redirected off the allowed sites" : /svg|html|xml|javascript/i.test(r.headers.get("content-type") || "") ? "not a photo" : "";
        if (why) { try { r.body && r.body.cancel(); } catch (_) {} return new Response("Not an image: " + why, { status: 415 }); }
        return new Response(r.body, { headers: { "content-type": ct, "cache-control": "private, max-age=86400" } });
      }
      if (p === "/critics") { // expert scores via Apify Wine-Searcher scraper (s-r~wine-searcher-scraper, ~5-10s, works on the free Apify plan), started then polled
        if (!env.APIFY_TOKEN) return json({ error: "no_token" });
        const A = "https://api.apify.com/v2", AH = { authorization: "Bearer " + env.APIFY_TOKEN };
        const run = url.searchParams.get("run");
        if (!run) {
          const name = (url.searchParams.get("name") || "").slice(0, 200);
          if (!name) return json({ error: "no name" }, 400);
          const r = await fetch(A + "/acts/s-r~wine-searcher-scraper/runs", { method: "POST", headers: { ...AH, "content-type": "application/json" }, body: JSON.stringify(WS_INPUT(name)) });
          const j = await r.json().catch(() => ({}));
          return j.data ? json({ run: j.data.id }) : json({ error: "start failed", status: r.status });
        }
        const r = await fetch(A + "/actor-runs/" + encodeURIComponent(run), { headers: AH });
        const d = (await r.json().catch(() => ({}))).data;
        if (!d) return json({ error: "run not found" });
        if (d.status === "READY" || d.status === "RUNNING") return json({ status: "running", secs: Math.round((d.stats && d.stats.runTimeSecs) || 0) });
        if (d.status !== "SUCCEEDED") return json({ status: "failed", reason: String(d.statusMessage || "").slice(0, 200) });
        const items = await (await fetch(A + "/datasets/" + d.defaultDatasetId + "/items?clean=1", { headers: AH })).json().catch(() => []);
        const it = Array.isArray(items) ? items[0] : null;
        const critics = wsCritics(it);
        if (!critics.length) return json({ status: "done", found: false });
        return json({ status: "done", found: true, name: it.title, vintage: it.vintage, critics, url: it.url });
      }
      if (p === "/vivino") {
        if (!vivinoOn(env)) return json({ found: false, off: true });
        return json(await vivino(url.searchParams.get("url"), url.searchParams.get("q"), url.searchParams.get("year")));
      }
      if (p === "/trynext" && request.method === "POST") {
        const b = await request.json().catch(() => ({}));
        const TRY_MODELS = [{ id: "@cf/openai/gpt-oss-120b", extra: { reasoning_effort: "low" }, max: 1800 }, { id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", extra: {}, max: 400 }];
        const ms = b.model ? [(MODELS[b.model] || WRITE_MODELS[b.model] || { id: b.model, extra: {}, max: 1800 })] : TRY_MODELS;
        const P = profile(env);
        const prompt = "You are a sommelier helping " + P.name + " decide what to try next. Their ratings use a 1-5 scale; " + scaleNote(P) + ".\n" + String(b.ctx || "").slice(0, 3500) + "\nSuggest 4 specific things to try next within this selection that they have NOT had yet: a sub-area, grape, style, or a well-known producer's bottling. Do not suggest any appellation, grape or producer listed above as already had. Base each on what they rate highly; avoid styles they rate low. Write each reason to them in second person (you, your), max 14 words, and only quote numbers that appear above. Output exactly 4 lines, each: name | reason. No other text.";
        let items = [], raw = "", out = null, used = "";
        for (const m of ms) {
          try { out = await env.AI.run(m.id, { messages: [{ role: "user", content: prompt }], max_tokens: m.max || 400, temperature: 0.4, ...m.extra }); } catch (e) { raw = String(e); continue; }
          raw = String(out?.response ?? out?.choices?.[0]?.message?.content ?? "");
          items = raw.split(/\r?\n/).map((l) => l.replace(/^[-*\d.\s]+/, "").split("|")).filter((x) => x.length >= 2 && x[0].trim()).slice(0, 4).map((x) => ({ name: x[0].replace(/\*/g, "").trim(), why: x.slice(1).join("|").replace(/\*/g, "").trim() }));
          used = m.id; if (items.length) break;
        }
        return json(items.length ? { items, model: used } : { items, raw: raw.slice(0, 400) });
      }
      if (p === "/write" && request.method === "POST") {
        return json(await writeCard(env, await request.json(), url.searchParams.get("wm")));
      }
      return json({ error: "unknown route" }, 404);
    } catch (e) { return json({ error: String(e.message || e).slice(0, 300) }, 500); }
}

const MATCH_JS = String.raw`// Label → wine list matcher. Runs in the browser (phone), not the Worker, to keep Worker CPU tiny.
var STOP = new Set(["winery", "vineyards", "vineyard", "estate", "estates", "wines", "wine", "cellars", "cellar",
  "family", "the", "de", "du", "des", "la", "le", "les", "di", "del", "della", "von", "and", "et", "y", "e",
  "red", "white", "blend", "reserve", "vino", "vin", "vinos", "company", "co"]);
var WEAK = new Set(["chateau", "domaine", "bodegas", "bodega", "tenuta", "weingut", "quinta", "castello", "clos", "cabernet", "sauvignon"]);
function norm(s) {
  return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
}
function toks(s) { return norm(s).split(" ").filter(function (t) { return t && !STOP.has(t) && !/^\d{4}$/.test(t); }); }
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  var prev = [], cur = [], i, j;
  for (j = 0; j <= b.length; j++) prev[j] = j;
  for (i = 1; i <= a.length; i++) {
    cur = [i];
    for (j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
function tokMatch(t, set) {
  if (set.has(t)) return 1;
  var best = 0;
  set.forEach(function (u) {
    if (t.length >= 4 && u.length >= 4 && (u.startsWith(t) || t.startsWith(u))) best = Math.max(best, 0.8);
    else if (t[0] === u[0] && t.length >= 5 && lev(t, u) <= 1) best = Math.max(best, 0.85);
    else if (t[0] === u[0] && t.length >= 7 && lev(t, u) <= 2) best = Math.max(best, 0.7);
  });
  return best;
}
function wt(t) { return WEAK.has(t) ? 0.35 : 1; }
function simT(SA, SB) {
  if (!SA.size || !SB.size) return 0;
  var hitA = 0, totA = 0, hitB = 0, totB = 0;
  SA.forEach(function (t) { totA += wt(t); hitA += wt(t) * tokMatch(t, SB); });
  SB.forEach(function (t) { totB += wt(t); hitB += wt(t) * tokMatch(t, SA); });
  var a = hitA / totA, b = hitB / totB;
  return (a + b) ? (2 * a * b) / (a + b) : 0;
}
function coverT(Q, T) {
  if (!T.size) return 0;
  var h = 0, tot = 0;
  T.forEach(function (t) { tot += wt(t); h += wt(t) * tokMatch(t, Q); });
  return h / tot;
}
function sim(a, b) { return simT(new Set(toks(a)), new Set(toks(b))); }

// Build once per page load.
function buildIndex(cache) {
  var wines = new Map(), byWinery = new Map();
  cache.forEach(function (e) {
    var key = norm(e.winery) + "|" + norm(e.wine_name);
    var w = wines.get(key);
    if (!w) {
      w = { key: key, winery: e.winery, wine_name: e.wine_name, region: e.region, W: new Set(toks(e.winery)), N: new Set(toks(e.wine_name)), vintages: [] };
      wines.set(key, w);
      var wk = norm(e.winery);
      byWinery.set(wk, (byWinery.get(wk) || 0) + 1);
    }
    w.vintages.push({ vintage: e.vintage, rating: e.your_rating });
  });
  var list = Array.from(wines.values()), pre = new Map();
  list.forEach(function (w, i) {
    w.solo = byWinery.get(norm(w.winery)) === 1;
    w.vintages.sort(function (a, b) { return (b.vintage || 0) - (a.vintage || 0); });
    new Set([].concat(Array.from(w.W), Array.from(w.N))).forEach(function (t) {
      var p = t.slice(0, 3);
      if (!pre.has(p)) pre.set(p, []);
      pre.get(p).push(i);
    });
  });
  return { list: list, pre: pre };
}

function matchLabel(read, idx, k) {
  k = k || 3;
  var REG = new Set(toks(read.region || ""));
  var QW = new Set(toks(read.winery || ""));
  var QN = new Set(toks([read.wine_name, read.grape].filter(Boolean).join(" ")));
  var QWN = new Set(toks([read.winery, read.wine_name].filter(Boolean).join(" ")));
  // region words must not count as winery/name evidence (e.g. "Beaujolais", "Alexander Valley")
  var QC = new Set(toks([read.winery, read.wine_name, read.grape, read.other_text].filter(Boolean).join(" ")).filter(function (t) { return !REG.has(t); }));
  var QA = new Set(toks([read.winery, read.wine_name, read.grape, read.region, read.other_text].filter(Boolean).join(" ")));
  var nameRead = toks(read.wine_name || "").filter(function (t) { return !WEAK.has(t); }).length > 0;
  var cand = new Set();
  QA.forEach(function (t) { (idx.pre.get(t.slice(0, 3)) || []).forEach(function (i) { cand.add(i); }); });
  var out = [];
  cand.forEach(function (i) {
    var w = idx.list[i];
    if (!w.WN) w.WN = new Set([].concat(Array.from(w.W), Array.from(w.N)));
    var sW = Math.max(simT(QW, w.W), coverT(QC, w.W) * 0.9);
    var sN = Math.max(simT(QN, w.N), coverT(QC, w.N) * 0.85);
    var score = 0.55 * sW + 0.45 * sN;
    if (sW < 0.3) score *= 0.5;
    if (sW >= 0.85 && w.solo && (!nameRead || sN >= 0.4)) score = Math.max(score, 0.9 * sW); // only wine from this producer, name not contradicted
    if (sW >= 0.3 || coverT(w.WN, QW) >= 0.8) score = Math.max(score, 0.9 * simT(QWN, w.WN)); // models sometimes swap winery / wine name
    out.push({ w: w, score: score, sN: sN });
  });
  out.sort(function (a, b) { return b.score - a.score; });
  return out.slice(0, k).map(function (o) {
    return {
      score: Math.round(o.score * 100) / 100, name_score: Math.round(o.sN * 100) / 100, key: o.w.key, winery: o.w.winery, wine_name: o.w.wine_name, region: o.w.region,
      vintages_on_file: o.w.vintages,
      exact_vintage_on_file: !!(read.vintage && o.w.vintages.some(function (x) { return Number(x.vintage) === Number(read.vintage); })),
    };
  });
}
function verdict(matches) {
  var top = matches[0];
  if (!top || top.score < 0.45) return "new";
  var gap = top.score - ((matches[1] && matches[1].score) || 0);
  if (top.score >= 0.8 && gap >= 0.15) return "confident";
  if (top.exact_vintage_on_file && top.score >= 0.7 && gap >= 0.05 && top.name_score >= 0.6) return "confident"; // producer + label year match a wine you have
  return "pick";
}
`;

const SCORE_JS = String.raw`// Predicted score + confidence. Runs in the browser.
var REGION_AVG = (typeof PROFILE !== 'undefined' && PROFILE.region_avg) || {};
var GRAPES = ["cabernet sauvignon", "cabernet franc", "petite sirah", "petit verdot", "pinot noir", "pinot grigio", "pinot gris", "sauvignon blanc",
  "chenin blanc", "gruner veltliner", "touriga nacional", "merlot", "zinfandel", "primitivo", "syrah", "shiraz", "malbec", "tempranillo",
  "sangiovese", "nebbiolo", "grenache", "garnacha", "mourvedre", "carmenere", "barbera", "riesling", "chardonnay", "viognier",
  "gewurztraminer", "albarino", "moscato", "montepulciano", "aglianico", "gamay", "tannat", "pinotage", "carignan", "dolcetto", "red blend", "bordeaux blend"];

var CATS = [["Sparkling", /\b(prosecco|champagne|cava|cremant|franciacorta|sparkling|brut|spumante|sekt|lambrusco)\b/], ["Ros\u00e9 Wine", /\b(rose|rosado|rosato)\b/],
  ["Fortified Wine", /\b(port|porto|sherry|madeira|marsala)\b/], ["Dessert Wine", /\b(sauternes|tokaji|ice ?wine|late harvest)\b/]];
function wineCat(id) {
  var t = " " + [id.grapeHint, id.wine_name, id.style].map(norm).join(" ") + " ";
  for (var i = 0; i < CATS.length; i++) if (CATS[i][1].test(t)) return CATS[i][0];
  return null;
}
function findGrape(texts) {
  var t = " " + texts.map(norm).join(" ") + " ";
  for (var i = 0; i < GRAPES.length; i++) if (t.indexOf(" " + GRAPES[i] + " ") >= 0) return GRAPES[i];
  return null;
}
function producerMatch(a, b) { // substring either way
  var s = norm(a), q = norm(b);
  return !!s && !!q && (s.indexOf(q) >= 0 || q.indexOf(s) >= 0);
}
function avg(xs) { return xs.length ? xs.reduce(function (a, b) { return a + b; }, 0) / xs.length : null; }
var r2 = function (x) { return Math.round(x * 100) / 100; };

// id: { winery, wine_name, vintage, region, style, wine_type, grapeHint }
var VQ=(typeof VINTAGE_CHART!=='undefined'&&VINTAGE_CHART)||{};
// Vintage quality: optional VINTAGE_CHART setting (see README). Score >=95 strong (+0.1), <=88 poor (-0.1), else 0.
function vqChart(id,variety,cat){
  var t=' '+norm([id.region,id.style,id.country,id.wine_name,id.grapeHint].join(' '))+' ';
  var v=variety||'',has=function(re){return re.test(t)};
  var red=!/chardonnay|sauvignon blanc|riesling|chenin|viognier|pinot gris|pinot grigio|white|blanc /.test(t+' '+v)&&cat!=='Sparkling'&&cat!=='Rosé Wine';
  if(has(/champagne/))return cat==='Sparkling'||/champagne/.test(t)?'champagne':null;
  if(cat)return null;
  if(has(/oregon|willamette|dundee|eola|chehalem|yamhill|ribbon ridge/))return red?'oregon':null;
  if(has(/washington|columbia valley|walla walla|red mountain|yakima|horse heaven|wahluke/))return red?'washington':null;
  if(has(/barossa|mclaren|south australia|eden valley/))return red?'barossa':null;
  if(has(/new zealand|marlborough|central otago|martinborough|hawke/))return /pinot noir/.test(t+' '+v)?'nz_pinot':null;
  if(has(/argentin|mendoza|uco valley|lujan|salta|patagonia/))return red?'argentina':null;
  if(has(/chile|maipo|colchagua|aconcagua|cachapoal|casablanca|rapel/))return red?'chile':null;
  if(has(/mosel|rheingau|nahe|pfalz|rheinhessen|germany|franken|baden/))return 'germany';
  if(has(/rioja/))return red?'rioja':null;
  if(has(/ribera del duero|ribera/))return red?'ribera':null;
  if(has(/priorat/))return red?'priorat':null;
  if(has(/barolo|barbaresco|langhe|piemonte|piedmont|roero|alba |nebbiolo/))return red?'piedmont':null;
  if(has(/brunello|montalcino/))return 'brunello';
  if(has(/chianti/))return 'chianti';
  if(has(/bolgheri|maremma|toscana|tuscany|super tuscan/))return red?'bolgheri':null;
  if(has(/pomerol|emilion|fronsac|castillon|blaye|cotes de bordeaux|lalande|bourg /))return red?'bdx_right':null;
  if(has(/medoc|pauillac|margaux|julien|estephe|pessac|graves|listrac|moulis|bordeaux/))return red?'bdx_left':null;
  if(has(/hermitage|crozes|cote rotie|cornas|saint joseph|st joseph|condrieu|northern rhone/))return 'rhone_n';
  if(has(/chateauneuf|gigondas|vacqueyras|cotes du rhone|rasteau|lirac|ventoux|cairanne|southern rhone|rhone/))return red?'rhone_s':null;
  if(has(/bourgogne|burgundy|cote de nuits|cote de beaune|nuits|gevrey|vosne|chambolle|morey|volnay|pommard|beaune|santenay|marsannay|fixin/))return red?'burg_red':null;
  if(has(/loire|touraine|chinon|saumur|bourgueil|sancerre|pouilly|vouvray|savennieres|anjou|montlouis|muscadet/)){
    if(red)return 'loire_cf';if(/chenin|vouvray|savennieres|montlouis/.test(t+' '+v))return 'loire_chenin';return 'loire_sb'}
  if(has(/california|napa|sonoma|alexander valley|russian river|dry creek|carneros|knights valley|rutherford|oakville|st helena|calistoga|stags leap|howell mountain|mount veeder|spring mountain|diamond mountain|atlas peak|coombsville|yountville|north coast|mendocino|lake county|paso robles|central coast|lodi|livermore|monterey|santa barbara|santa lucia|santa rita|sta rita|edna valley|arroyo seco|santa cruz|sierra foothills|amador|el dorado|anderson valley|sonoma coast|chalk hill|clarksburg|temecula|contra costa/)){
    var g=t+' '+v;
    if(/pinot noir/.test(g))return 'ca_pinot';
    if(/chardonnay/.test(g))return 'ca_chard';
    if(/zinfandel/.test(g))return 'ca_zin';
    if(/merlot/.test(g)&&!/cabernet/.test(g))return 'ca_merlot';
    if(/syrah|shiraz|grenache|mourvedre|petite sirah|rhone|gsm|carignan/.test(g))return 'ca_rhone';
    return red?'ca_cab':null}
  return null}
var VQ_NAME={ca_cab:'Napa/CA Cabernet',ca_pinot:'CA Pinot Noir',ca_rhone:'CA Rhône-style',ca_zin:'CA Zinfandel',ca_chard:'CA Chardonnay',ca_merlot:'CA Merlot',oregon:'Oregon',washington:'Washington',bdx_left:'Bordeaux Left Bank',bdx_right:'Bordeaux Right Bank',rhone_s:'Southern Rhône',rhone_n:'Northern Rhône',burg_red:'Burgundy',champagne:'Champagne',loire_cf:'Loire Cab Franc',loire_chenin:'Loire Chenin',loire_sb:'Loire Sauv Blanc',piedmont:'Piedmont',brunello:'Brunello',chianti:'Chianti',bolgheri:'Tuscany',rioja:'Rioja',ribera:'Ribera del Duero',priorat:'Priorat',argentina:'Argentina',chile:'Chile',germany:'German Riesling',barossa:'Barossa/McLaren Vale',nz_pinot:'NZ Pinot Noir'};
function vintageAdj(id,variety,cat){var y=id.vintage?Number(id.vintage):null;if(!y)return {adj:0,note:'no vintage'};
  var k=vqChart(id,variety,cat);if(!k||!VQ[k])return {adj:0,note:'no vintage chart for this region'};
  var s=VQ[k][y-2000];if(s==null)return {adj:0,note:VQ_NAME[k]+' '+y+' not rated yet'};
  var a=s>=95?0.1:s<=88?-0.1:0;return {adj:a,note:VQ_NAME[k]+' '+y+': '+s+' pts ('+(a>0?'strong':a<0?'weak':'average')+' year)'}}

function predict(id, cache) {
  var rated = cache.filter(function (e) { return e.your_rating != null; });
  var key = norm(id.winery) + "|" + norm(id.wine_name);
  var sameWine = cache.filter(function (e) { return norm(e.winery) + "|" + norm(e.wine_name) === key; });
  var vint = id.vintage ? Number(id.vintage) : null;
  var variety = findGrape([id.grapeHint || "", id.wine_name || "", id.style || ""]);
  var cat = wineCat(id);
  if (cat) variety = null;
  var WHITE = ["riesling","chardonnay","sauvignon blanc","pinot grigio","pinot gris","viognier","chenin blanc","gewurztraminer","albarino","gruner veltliner","moscato"];
  var broad = cat || (variety && WHITE.indexOf(variety) >= 0 ? "White Wine" : "Red Wine");

  // ---- Tier 1: exact wine + vintage already rated
  var exact = sameWine.filter(function (e) { return vint && Number(e.vintage) === vint && e.your_rating != null; });
  if (exact.length) {
    var s1 = exact[0].your_rating;
    return { score: s1, tier: 1, confidence: "high", cat: cat, variety: cat || variety || id.style || null, reason: "Your own rating for the " + vint + ".", parts: null };
  }

  // ---- type (variety) selection
  var typeMatch;
  if (cat) typeMatch = function (e) { return e.wine_type === cat; };
  else if (variety) typeMatch = function (e) { return norm(e.wine_name).indexOf(variety) >= 0 || norm(e.regional_wine_style).indexOf(variety) >= 0; };
  else if (id.style) typeMatch = function (e) { return norm(e.regional_wine_style) === norm(id.style); };
  else typeMatch = function () { return false; };
  var typeLabel = cat || variety || id.style || null;
  var baseVals = rated.filter(function (e) { return e.wine_type === broad; }).map(function (e) { return e.your_rating; });
  var baseAvg = avg(baseVals.length ? baseVals : rated.map(function (e) { return e.your_rating; }));

  var region = norm(id.region);
  var regionAvg = REGION_AVG[region];
  var regionSrc = "your " + id.region + " avg";
  if (regionAvg == null && region) {
    var rr = rated.filter(function (e) { return norm(e.region) === region && e.wine_type === broad; }).map(function (e) { return e.your_rating; });
    if (rr.length >= 3) regionAvg = avg(rr);
  }
  var typeVals = rated.filter(typeMatch).map(function (e) { return e.your_rating; });
  var typeAvg = avg(typeVals);
  if (regionAvg == null) { regionAvg = typeAvg != null ? typeAvg : baseAvg; regionSrc = typeAvg != null ? "no region data, used type avg" : "no region data, used your " + broad.toLowerCase() + " avg"; }
  if (typeAvg == null) typeAvg = regionAvg;

  var otherVint = sameWine.filter(function (e) { return e.your_rating != null && Number(e.vintage) !== vint; });
  var prodRatedSameType = rated.filter(function (e) { return producerMatch(e.winery, id.winery) && norm(e.winery) + "|" + norm(e.wine_name) !== key && typeMatch(e); });
  var prodAll = cache.filter(function (e) { return producerMatch(e.winery, id.winery); });
  var prodRatedAll = prodAll.filter(function (e) { return e.your_rating != null; });

  var producerAvg = avg(prodRatedSameType.map(function (e) { return e.your_rating; }));
  var producerSrc = producerAvg != null ? prodRatedSameType.length + " other " + (typeLabel || "") + " from this producer" : "no producer history, used region";
  if (producerAvg == null) producerAvg = regionAvg;

  var hist = avg(otherVint.map(function (e) { return e.your_rating; })), histSrc;
  if (hist != null) histSrc = "your other vintages (" + otherVint.map(function (e) { return e.vintage + ": " + e.your_rating; }).join(", ") + ")";
  else if (prodRatedSameType.length) { hist = avg(prodRatedSameType.map(function (e) { return e.your_rating; })); histSrc = "no other vintages, used producer"; }
  else if (typeVals.length) { hist = typeAvg; histSrc = "no other vintages, used type avg"; }
  else { hist = regionAvg; histSrc = "no other vintages, used region"; }

  // vintage trend bonus (3+ prior vintages)
  var trend = 0;
  var prior = otherVint.filter(function (e) { return e.vintage; }).sort(function (a, b) { return a.vintage - b.vintage; });
  if (prior.length >= 3) {
    var up = 0, down = 0;
    for (var i = 1; i < prior.length; i++) { if (prior[i].your_rating > prior[i - 1].your_rating) up++; else if (prior[i].your_rating < prior[i - 1].your_rating) down++; }
    if (up > 0 && down === 0) trend = 0.05; else if (down > 0 && up === 0) trend = -0.05;
  }

  var va = vintageAdj(id, variety, cat);
  var raw = hist * 0.40 + producerAvg * 0.25 + typeAvg * 0.20 + regionAvg * 0.15 + trend + va.adj;
  var ownMax = Math.max.apply(null, [0].concat(otherVint.map(function (e) { return e.your_rating; })));
  var score = Math.min(raw, Math.max(4.7, ownMax), 5.0);

  // Confidence: data depth
  var conf = "low";
  if (otherVint.length >= 3 || prodRatedAll.length >= 5) conf = "high";
  else if (otherVint.length >= 1 || prodRatedAll.length >= 2) conf = "medium";
  var why = conf === "high" ? (otherVint.length >= 3 ? otherVint.length + " other vintages rated" : prodRatedAll.length + " wines from this producer rated")
    : conf === "medium" ? (otherVint.length ? otherVint.length + " other vintage" + (otherVint.length > 1 ? "s" : "") + " rated" : prodRatedAll.length + " wines from this producer rated")
    : "No prior history for this wine or producer";

  return {
    score: r2(score), tier: 2, confidence: conf, variety: typeLabel, cat: cat,
    reason: why + ". Vintage: " + va.note + ".",
    parts: [
      ["Wine history", hist, 0.40, histSrc],
      ["Producer", producerAvg, 0.25, producerSrc],
      ["Type" + (typeLabel ? " (" + typeLabel + ")" : ""), typeAvg, 0.20, typeVals.length + " rated"],
      ["Region", regionAvg, 0.15, regionSrc],
    ].map(function (p) { return { label: p[0], value: r2(p[1]), weight: p[2], src: p[3] }; }),
    trend: trend, vadj: va,
  };
}

function scoreColor(s) { return s >= 4.0 ? "#4ade80" : s >= 3.0 ? "#facc15" : s >= 2.4 ? "#D85A30" : "#ef4444"; }
var CONF_COLOR = { high: "#4ade80", medium: "#EF9F27", low: "#D85A30" };
// Rule-based card fields (instant, no model): decant, occasion fit, pairings.
var GCLASS={"cabernet sauvignon":"bold","syrah":"bold","shiraz":"bold","petite sirah":"bold","malbec":"bold","zinfandel":"bold","primitivo":"bold","tempranillo":"bold","nebbiolo":"bold","aglianico":"bold","tannat":"bold","touriga nacional":"bold","petit verdot":"bold","mourvedre":"bold","red blend":"bold","bordeaux blend":"bold","montepulciano":"bold",
"merlot":"medium","sangiovese":"medium","grenache":"medium","garnacha":"medium","carmenere":"medium","barbera":"medium","cabernet franc":"medium","carignan":"medium","dolcetto":"medium","pinotage":"medium",
"pinot noir":"light","gamay":"light",
"riesling":"white","chardonnay":"white","sauvignon blanc":"white","pinot grigio":"white","pinot gris":"white","viognier":"white","chenin blanc":"white","gewurztraminer":"white","albarino":"white","gruner veltliner":"white","moscato":"white"};
var TANNIN={bold:4.0,medium:3.2,light:2.3};
var OCC_RULES={bold:[[5,"Bold and structured"],[3,"A lot for casual sipping"],[4,"Shines with a hearty meal"],[3,"Big tannins, slow sipper"],[5,"Made for grilled meat"]],
 medium:[[4,"Food-friendly and polished"],[4,"Approachable by the glass"],[5,"Versatile crowd-pleaser"],[4,"Smooth enough to sip"],[3,"Fine, not a grill wine"]],
 light:[[4,"Elegant with dinner"],[5,"Easy, approachable pour"],[4,"Pairs with most weeknight food"],[4,"Soft and sippable"],[2,"Too delicate for the grill"]],
 white:[[3,"Fine, not a statement bottle"],[4,"Easy by the glass"],[3,"Depends on the dish"],[3,"Light for a long session"],[2,"Not a BBQ wine"]]};
var OCC_KEYS=["Restaurant dinner","Bar / wine bar","Home dinner","After-dinner / gaming","Celebration / BBQ"];
var FOOD_MAP={"beef":["Grilled ribeye","Beef tenderloin"],"lamb":["Roasted lamb chops","Lamb chops"],"veal":["Grilled veal chop","Veal chop"],"poultry":["Roast chicken","Roast chicken"],"pork":["Grilled pork chops","Pork tenderloin"],
"game":["Venison loin","Seared duck breast"],"duck":["Seared duck breast","Seared duck breast"],"pasta":["Pasta bolognese","Pasta bolognese"],"cured meat":["Charcuterie board","Charcuterie board"],
"mild and soft cheese":["Brie","Brie"],"goat cheese":["Goat cheese","Goat cheese"],"vegetarian":["Roasted vegetables","Roasted vegetables"],"appetizers":["Crostini","Crostini"],"spicy food":[null,"Thai-style chicken"]};
var FALLBACK={bold:["Grilled ribeye","Braised short ribs","Lamb chops"],medium:["Roast chicken","Pasta bolognese","Pork tenderloin"],light:["Roast chicken","Seared duck breast","Brie"],white:["Roast chicken","Pork tenderloin","Thai-style chicken"]};
function wineClass(variety,grapes){var g=(variety&&GCLASS[variety])||null;
  if(!g&&grapes&&grapes.length){for(var i=0;i<grapes.length;i++){var k=norm(grapes[i]);if(GCLASS[k]){g=GCLASS[k];break}}}
  return g||"medium"}
function decantFor(cls,tannin,vintage){if(cls==="white")return {range:"No decant needed",aer:"Serve chilled"};
  var t=tannin!=null?tannin:TANNIN[cls],r,a,lo,hi;
  if(t<2.5){lo=0;hi=15;a="Don't aerate (too delicate)"}else if(t<=3.5){lo=20;hi=30;a="or 10 min aerated"}else if(t<=4.2){lo=30;hi=45;a="or 10-15 min aerated"}else{lo=45;hi=60;a="or 15-20 min aerated"}
  var age=vintage?(new Date().getFullYear()-Number(vintage)):0;if(age>=10&&lo>0){var cut=Math.min(10,Math.floor(age/10)*7);lo=Math.max(10,lo-cut);hi=Math.max(lo+5,hi-cut)}
  if(t>4.2&&age<=3&&age>=0)hi=90;
  return {range:lo+"-"+hi+" min",aer:a}}
function rulesFor(id,p,viv){var grapes=viv&&viv.found?viv.grapes:null,cls=p.cat?"white":wineClass(GRAPES.indexOf(p.variety)>=0?p.variety:null,grapes);
  var tannin=viv&&viv.found&&viv.tannin!=null?viv.tannin:null,dec=decantFor(cls,tannin,id.vintage);
  var occ={};OCC_KEYS.forEach(function(k,i){var o=OCC_RULES[cls][i];occ[k]={score:o[0],reason:o[1]}});
  if(p.score>=4.3&&cls!=="white")occ["Restaurant dinner"]={score:5,reason:"Special-occasion level for you"};
  var tannic=cls==="bold",pairs=[];
  (viv&&viv.found?viv.foods:[]).forEach(function(f){var m=FOOD_MAP[norm(f)];if(!m)return;var d=m[tannic?0:1];if(d&&pairs.indexOf(d)<0)pairs.push(d)});
  FALLBACK[cls].forEach(function(d){if(pairs.length<3&&pairs.indexOf(d)<0)pairs.push(d)});
  return {cls:cls,decant:dec.range,aerator:dec.aer,occasions:occ,pairings:pairs.slice(0,3),src:viv&&viv.found&&viv.foods&&viv.foods.length?"Vivino tags + pairing rules":"pairing rules"}}
`;

const APP_HTML = String.raw`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#1a1410"><title>Winer</title><style>
*{box-sizing:border-box}body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;margin:0;padding:16px;background:#1a1410;color:#f5f0e8;max-width:520px;margin:0 auto}
h1{font-size:18px;margin:4px 0 12px;color:#b5a892;font-weight:600}.tq{display:flex;gap:8px;margin-top:10px}.tq input{flex:1;min-width:0;background:#2a2118;border:1px solid #4a3d2a;color:#f5f0e8;border-radius:10px;padding:11px 12px;font-size:16px}.tq button{background:#3a2f22;border:1px solid #4a3d2a;color:#f5f0e8;border-radius:10px;padding:0 16px;font-size:15px;font-weight:600}.logo{display:flex;align-items:center;gap:12px;margin:4px 0 14px}.lw{font-family:Georgia,'Times New Roman',serif;font-style:italic;font-size:30px;font-weight:700;color:#f5f0e8;letter-spacing:-.5px;line-height:1.1}.lt{font-size:12px;color:#b5a892;margin-top:2px}.trl{display:flex;flex-wrap:wrap;gap:12px;font-size:12px;color:#b5a892;margin:4px 0 12px}.trl span{display:flex;align-items:center;gap:6px}.trr{margin-bottom:12px}.trh{display:flex;justify-content:space-between;align-items:baseline;font-size:11px;color:#9b8f7f;margin-bottom:5px}.trh b{color:#e8dcc8;font-size:13px;font-weight:600}.trt{position:relative;height:14px;margin:0 7px}.trt:before{content:'';position:absolute;left:0;right:0;top:6px;height:2px;background:#3a2f22;border-radius:2px}.trd{display:inline-block;width:14px;height:14px;border-radius:50%;box-sizing:border-box}.trt .trd{position:absolute;top:0;transform:translateX(-50%)}.trd.o{border:2px solid #b5a892;background:#1a1410}.trd.f{background:#f28b9b;border:2px solid #1a1410}.trd.t{background:#c4425c;border:2px solid #1a1410}.tre{display:flex;justify-content:space-between;font-size:11px;color:#8a7d6a;margin-top:3px}.trln{display:none}
label.btn{display:block;text-align:center;padding:18px;border-radius:14px;background:#7b1e2b;font-size:18px;font-weight:600;cursor:pointer}
input[type=file]{display:none}.muted{color:#9b8f7f;font-size:13px}.thumb{width:100%;max-height:330px;cursor:zoom-in;object-fit:cover;border-radius:12px;margin:12px 0 4px}#shov{position:fixed;inset:0;background:rgba(10,8,6,.88);z-index:50;display:flex;align-items:center;justify-content:center;padding:16px}.shb{max-width:420px;width:100%;text-align:center}.shb img{width:100%;max-height:72vh;object-fit:contain;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.6)}.thumb.lim{object-fit:contain;background:#1d1711}.thumb.limo{filter:grayscale(1) brightness(.8);border:2px dashed #8a7d6a;box-sizing:border-box}
.card{background:linear-gradient(160deg,#2a2118 0%,#1f1812 100%);border:1px solid #3a2f22;border-radius:20px;padding:26px 22px;text-align:center;margin:12px 0;box-shadow:0 8px 32px rgba(0,0,0,.4)}
.ring-wrap{position:relative;width:140px;height:140px;margin:0 auto 12px}.ring-wrap svg{transform:rotate(-90deg)}
.ring-bg{fill:none;stroke:#3a2f22;stroke-width:10}.ring-fg{fill:none;stroke-width:10;stroke-linecap:round;transition:stroke-dashoffset .6s}
.ring-label{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}.score{font-size:38px;font-weight:700}
.confidence{font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.5px;margin-bottom:16px}
.wine-name{font-size:20px;font-weight:700;margin-bottom:4px}.wine-meta{font-size:14px;color:#b5a892;margin-bottom:12px}
.reason{font-size:13px;color:#9b8f7f;line-height:1.5;border-top:1px solid #3a2f22;padding-top:12px}
.chips{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin:10px 0 0}.hr{border-top:1px solid #3a2f22;margin:14px 0 0}
.chip{background:#2a2118;border:1px solid #3a2f22;color:#f5f0e8;border-radius:999px;padding:7px 12px;font-size:14px}.chip.on{background:#7b1e2b;border-color:#7b1e2b}
.why{margin-top:12px;font-size:13px;text-align:left;display:none}.why.open{display:block}.why div{display:flex;justify-content:space-between;padding:4px 0;border-top:1px solid #3a2f22;gap:8px}
.link{background:none;border:0;color:#b5a892;text-decoration:underline;font-size:13px;margin-top:10px;cursor:pointer}
.alt{background:#231c1b;border-radius:12px;padding:6px 12px;margin:8px 0}.alt button{display:flex;justify-content:space-between;width:100%;background:none;border:0;border-top:1px solid #333;color:#eee;padding:10px 0;text-align:left;font-size:15px;gap:8px}
.alt button:first-child{border-top:0}.alt button.on{color:#facc15}.s{color:#9c9}
.fc{text-align:left}.fc .summary{font-size:14px;font-style:italic;color:#d4c8b5;text-align:center;margin:0 0 18px;line-height:1.5;border-bottom:1px solid #3a2f22;padding:0 4px 16px}
.sec{margin-bottom:18px}.st{font-size:12px;text-transform:uppercase;letter-spacing:.6px;color:#9b8f7f;margin-bottom:8px;font-weight:600}
.row{display:flex;gap:10px;margin-bottom:10px}.box{flex:1;background:#241c14;border:1px solid #3a2f22;border-radius:12px;padding:12px;text-align:center}
.box.un{opacity:.45}.bl{font-size:11px;color:#9b8f7f;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px}.bv{font-size:20px;font-weight:700}.bv.ut{font-size:14px;font-weight:500;color:#6b5f4f}.bs{font-size:11px;color:#9b8f7f;margin-top:2px}
.adv{background:#241c14;border:1px solid #3a2f22;border-radius:12px;padding:12px;font-size:13px;color:#d4c8b5;line-height:1.5}
.tags{display:flex;flex-wrap:wrap;gap:8px}.tag{background:#2f261a;border:1px solid #4a3d2a;border-radius:20px;padding:6px 14px;font-size:13px;color:#e8dcc8}
.pn{font-size:11px;color:#8a7d6a;margin-top:8px;font-style:italic}.og{display:grid;grid-template-columns:1fr 1fr;gap:10px}.oi{background:#241c14;border-radius:10px;padding:10px 12px}
.on{font-size:12px;color:#b5a892;margin-bottom:4px}.os{font-size:18px;font-weight:700}.or{font-size:11px;color:#8a7d6a;line-height:1.4}
.si{display:flex;justify-content:space-between;background:#241c14;border-radius:10px;padding:10px 12px;margin-bottom:8px;font-size:13px;gap:8px}.sr{font-weight:700;color:#4ade80}
.su{background:#241c14;border-radius:10px;padding:10px 12px;font-size:12px;color:#6b5f4f;font-style:italic;text-align:center}
.tn{background:#241c14;border:1px solid #3a2f22;border-radius:12px;padding:12px;font-size:13px;line-height:1.6;color:#d4c8b5;font-style:italic}
.ld{color:#6b5f4f;font-size:13px;font-style:italic;text-align:center;padding:8px}
.exb{cursor:pointer}.exd{margin-top:8px;background:#1d1711;border:1px solid #3a2f22;border-radius:10px;padding:8px 12px;text-align:left;font-size:13px}.exd div{display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid #2a2118;color:#e8dcc8}.exd .exf{border-bottom:0;color:#9b8f7f}.exl{display:block;margin-top:6px;color:#f0c987;font-size:12px}.cfm{display:inline-block;margin-left:5px;vertical-align:2px;font-size:10px;font-weight:400;color:#b5a892;letter-spacing:1px}.wls{white-space:nowrap}.cli .wls{flex:none;width:84px;display:flex;align-items:center;justify-content:center}.cli .cfm{width:26px;text-align:left}.tni{background:#241c14;border-radius:10px;padding:9px 12px;margin-bottom:6px}.tni b{display:block;font-size:13px;color:#e8dcc8}.tni span{font-size:12px;color:#9b8f7f}
.why>div>span:last-child{white-space:nowrap;flex:none;text-align:right;padding-left:6px}.why>div>span:first-child{flex:1;min-width:0}.navl{display:flex;justify-content:space-between;gap:10px;margin:10px 0 2px;font-size:13px}.navb{gap:8px;margin:14px 0 6px}.navb .wlink{flex:1;display:flex;align-items:center;justify-content:center;text-align:center;white-space:normal;line-height:1.25;min-height:50px;padding:8px 4px;font-size:15px;font-weight:600;text-decoration:none;background:#241c14;border:1px solid #3a2f22;border-radius:12px;box-sizing:border-box}.navb .wlink:active{background:#2f261a}.hdr{display:flex;align-items:center;justify-content:space-between;gap:8px}.hdr>.logo{flex:1;min-width:0}body.home .hm{display:none}.hm{position:relative;flex:none;margin-bottom:8px}.hm>summary{list-style:none;display:flex;align-items:center;justify-content:center;width:46px;height:46px;border-radius:12px;background:#241c14;border:1px solid #3a2f22;color:#f0c987;font-size:22px;cursor:pointer;user-select:none;-webkit-tap-highlight-color:transparent}.hm>summary::-webkit-details-marker{display:none}.hm[open]>summary{background:#2f261a}.hmp{position:absolute;right:0;top:54px;z-index:60;width:230px;background:#241c14;border:1px solid #3a2f22;border-radius:14px;padding:6px;box-shadow:0 14px 32px rgba(0,0,0,.55);box-sizing:border-box}.hmi{display:flex;align-items:center;gap:12px;width:100%;min-height:50px;padding:0 14px;margin:0;box-sizing:border-box;background:none;border:0;border-radius:10px;color:#f0c987;font-size:16px;font-weight:600;font-family:inherit;text-align:left;cursor:pointer}.hmi:active{background:#2f261a}.hmi.hms{background:#7b1e2b;color:#fff;margin-bottom:4px;letter-spacing:.5px}.stb{margin:10px 0 0}.stb .wlink{min-height:46px}body:not(.home) #dock,body:not(.home) .navb{display:none}.acwrap{margin-top:4px}.achd{display:flex;gap:14px;align-items:center;background:linear-gradient(135deg,var(--acbg),var(--acin));border:1px solid var(--acln);border-radius:16px;padding:16px}.aclv{width:64px;height:64px;flex:none;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:32px;background:radial-gradient(circle at 35% 30%,#fff5 0,#e2b33c 45%,#a87a1e 100%);box-shadow:0 0 0 2px #e2b33c,0 6px 18px #e2b33c44}.acb{flex:1;min-width:0}.acsub{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--acmu)}.aclname{font-size:22px;font-weight:700;color:var(--acgold);font-family:Georgia,serif;margin:2px 0 6px}.acstats{display:flex;gap:8px;margin:10px 0 4px}.acstats>div{flex:1;background:var(--acbg);border:1px solid var(--acln);border-radius:12px;padding:10px 4px;text-align:center}.acstats b{display:block;font-size:20px;color:var(--actx)}.acstats span{font-size:11px;color:var(--acmu)}.acsec{margin:20px 2px 8px;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--acgold)}.acmu{color:var(--acmu);font-weight:500;letter-spacing:0}.acrow{display:flex;gap:14px;align-items:center;background:var(--acbg);border:1px solid var(--acln);border-radius:14px;padding:12px 14px;margin-bottom:8px}.acoff{opacity:.62}.acm{position:relative;flex:none}.acm svg{display:block;filter:drop-shadow(0 3px 6px rgba(0,0,0,.45))}.actg{font:italic 14px/1.3 Georgia,serif;color:var(--acgold);margin:3px 0 2px}.acr{position:absolute;bottom:-6px;left:50%;transform:translateX(-50%);font-style:normal;font-size:10px;font-weight:800;background:#1a1410;color:#f5ede0;border-radius:8px;padding:1px 6px;border:1px solid #ffffff33}.acn{font-size:15px;font-weight:700;color:var(--actx)}.actn{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;margin-left:4px}.acnew{font-size:10px;font-weight:800;background:#e0607a;color:#fff;border-radius:6px;padding:1px 6px;margin-left:4px;vertical-align:2px}.acd{font-size:13px;color:var(--acmu);margin-top:2px;line-height:1.35}.acbar{height:6px;border-radius:4px;background:var(--acin);margin-top:8px;overflow:hidden}.acbar span{display:block;height:100%;border-radius:4px;background:linear-gradient(90deg,var(--acgold),#e2b33c)}.acbar.acbig{height:8px}.acv{font-size:11px;color:var(--acmu);margin-top:4px}.acp{display:none}.acp i{width:14px;height:4px;border-radius:2px;background:var(--acln)}.acfoot{font-size:11px;color:var(--acmu);text-align:center;margin:18px 0 8px}.navb .wlink.achb{flex-direction:column;position:relative;min-height:56px}.achb .acbn{display:block;font-size:12px;font-weight:500;opacity:.75;margin-top:3px}.acdot{position:absolute;top:9px;right:12px;width:9px;height:9px;border-radius:50%;background:#e0607a}.actoast{position:fixed;left:50%;top:14px;transform:translate(-50%,-140%);transition:transform .35s ease;z-index:90;display:flex;gap:12px;align-items:center;background:#241c14;border:1px solid #e2b33c;color:#f5ede0;border-radius:14px;padding:12px 16px;box-shadow:0 10px 30px rgba(0,0,0,.6);font-size:14px;max-width:88%;cursor:pointer}.actoast.acin{transform:translate(-50%,0)}.actoast b{color:#f0c987;font-size:12px;letter-spacing:.08em;text-transform:uppercase}.acti{display:flex}.acti .acm svg{filter:none}.acwrap{--acbg:#241c14;--acln:#3a2f22;--acgold:#f0c987;--actx:#e8dcc8;--acmu:#9c8e78;--acin:#1a1410}.cli{display:flex;align-items:center;gap:10px;width:100%;background:#241c14;border:0;border-radius:10px;padding:10px 12px;margin-bottom:8px;color:#e8dcc8;text-align:left;cursor:pointer}.clt{flex:1;font-size:13px;min-width:0}.clt b{display:block;color:#e8dcc8;font-weight:600}.clt span{font-size:11px}.clc{font-size:12px;color:#9b8f7f;background:#2f261a;border-radius:999px;padding:2px 8px}
.opv small{display:block;font-size:10px;font-weight:400;color:#8a7d6a;text-align:right}.opv{text-align:right}.wts{display:flex;gap:4px;overflow-x:auto;margin:-6px -4px 14px;padding:0 4px 4px;scrollbar-width:none}.wts button{flex:none;background:none;border:0;border-bottom:2px solid transparent;color:#9b8f7f;font-size:13px;padding:6px 8px}.wts button.on{color:#f5f0e8;border-bottom-color:#c4425c;font-weight:600}
.tp{text-align:left}.crumbs{font-size:13px;color:#9b8f7f;margin-bottom:12px}.crumbs button{background:none;border:0;color:#f0c987;font-size:13px;padding:0;cursor:pointer}.tph{display:flex;justify-content:space-around;text-align:center;margin-bottom:14px}.tph b{display:block;font-size:22px;color:#f5f0e8}.tph span{font-size:11px;color:#9b8f7f;text-transform:uppercase;letter-spacing:.5px}.dvg.dvn{grid-template-columns:96px 1fr 42px}.dvx{font-size:12px;text-align:right;font-variant-numeric:tabular-nums}.dvg{display:grid;grid-template-columns:70px 1fr 42px;gap:12px 10px;align-items:center;font-size:13px;color:#e8dcc8;margin:6px 0 2px}.dv{position:relative;height:10px;background:#241c14;border-radius:999px}.dv:after{content:'';position:absolute;left:50%;top:-3px;bottom:-3px;width:1px;background:#4a3c2c}.dv i{position:absolute;top:0;bottom:0;border-radius:999px}
.tabs{display:flex;flex-wrap:wrap;justify-content:center;gap:6px;margin:0 0 10px}.tabs button{flex:none}.tabs button{background:#241c14;border:1px solid #3a2f22;color:#b5a892;border-radius:999px;padding:6px 12px;font-size:12px}.tabs button.on{background:#7b1e2b;border-color:#7b1e2b;color:#fff}.pie{display:block;width:200px;height:200px;margin:6px auto 12px}.pie path,.pie circle{cursor:pointer}.tlg{display:flex;flex-direction:column;gap:4px}.tlh{display:grid;grid-template-columns:12px 1fr auto 52px;gap:8px;font-size:10px;color:#8a7d6a;text-transform:uppercase;letter-spacing:.5px;padding:0 10px}.tlh span:last-child{text-align:right}.tli{display:grid;grid-template-columns:12px 1fr auto 52px;gap:8px;align-items:center;background:#241c14;border:0;border-radius:8px;padding:8px 10px;color:#e8dcc8;font-size:13px;text-align:left;cursor:pointer}.sw2{width:12px;height:12px;border-radius:3px}.tlc{font-size:12px;color:#9b8f7f}.tla{font-weight:700;text-align:right}
.opi{font-size:12px;color:#9b8f7f;padding:4px 0 6px;line-height:1.4}.why .opr{align-items:center}.opr b{display:block;font-size:13px;color:#e8dcc8;font-weight:600}.opn{display:block;font-size:11px;color:#8a7d6a;line-height:1.35}.opv{font-size:18px;font-weight:700;flex:none}.acts{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:10px}.clr{display:flex;align-items:center;gap:6px;padding:6px 0;border-bottom:1px solid #2f261a}.clrn{flex:1;font-size:14px;color:#e8dcc8}.mini{background:#2a2118;border:1px solid #4a3d2a;color:#e8dcc8;border-radius:999px;padding:6px 10px;font-size:12px}.clm{margin-top:10px;font-size:13px;color:#b5a892}.clm b{display:block;color:#e8dcc8;margin-bottom:6px}.cstep{display:flex;align-items:center;gap:12px;margin-bottom:8px}.cstep span{font-size:20px;font-weight:700;color:#f5f0e8;min-width:24px;text-align:center}.cloc,.clm select{display:block;width:100%;box-sizing:border-box;margin-top:6px;background:#2a2118;border:1px solid #4a3d2a;color:#f5f0e8;border-radius:8px;padding:9px 10px;font-size:16px}.clm select{display:inline-block;width:auto;margin:0 6px}.cdiv{display:flex;align-items:center;justify-content:center;gap:10px;margin:20px 0 10px;font-size:11px;font-weight:600;letter-spacing:2.5px;text-transform:uppercase;color:#d4af5a}.cdiv:before,.cdiv:after{content:'';flex:1;height:1px;background:#6b5a36}.cdo{border:1px solid #6b5a36;background:#211a12}.cll{display:block;color:#9b8f7f;font-size:11px}.act{background:#2a2118;border:1px solid #4a3d2a;color:#e8dcc8;border-radius:999px;padding:8px 14px;font-size:13px}.wlink{color:#f0c987;cursor:pointer;white-space:nowrap;font-style:normal}.wlso{margin:10px 0 12px;font-size:13px;display:flex;flex-wrap:wrap;gap:4px 10px;align-items:center}.wlso .wlink{font-size:13px}.wlso .wlink.on{text-decoration:underline;font-weight:600}.tnta{width:100%;box-sizing:border-box;background:#2a2118;border:1px solid #4a3d2a;color:#f5f0e8;border-radius:10px;padding:10px 12px;font-size:16px;font-family:inherit;line-height:1.5;resize:vertical}.tnb{display:flex;gap:8px;justify-content:center;margin-top:8px}.tnu{cursor:pointer}.deep{margin-top:12px;background:#1d1711;border:1px solid #3a2f22;border-radius:12px;padding:12px;text-align:left}.dsum{font-size:14px;line-height:1.5;margin-bottom:8px;color:#e8dcc8}.dr{display:flex;gap:10px;font-size:13px;padding:5px 0;border-top:1px solid #2a2118}.dr b{flex:none;width:78px;color:#9b8f7f;font-weight:600}.dr span{flex:1;color:#d4c8b5;line-height:1.4}.dsrc{font-size:11px;color:#8a7d6a;margin-top:8px;line-height:1.5}.dsrc a{color:#b5a892}.dcx{background:#3b2a07;color:#facc15;border-radius:8px;padding:8px 10px;font-size:13px;margin-bottom:8px;display:flex;gap:8px;align-items:center;justify-content:space-between}body:not(.home) .quip{display:none}.quip{min-height:calc(100vh - 400px);display:flex;flex-direction:column;align-items:center;justify-content:center;cursor:pointer;-webkit-tap-highlight-color:transparent;padding:10px 4px}.qb{position:relative;background:#241c14;border:1px solid #3a2f22;border-radius:18px;padding:20px 22px;max-width:340px;text-align:center}.qb:before{content:'';position:absolute;top:-9px;left:28px;width:16px;height:16px;background:#241c14;border-left:1px solid #3a2f22;border-top:1px solid #3a2f22;transform:rotate(45deg)}#quipt{font-family:Georgia,'Times New Roman',serif;font-style:italic;font-size:20px;line-height:1.4;color:#f5f0e8;transition:opacity .18s}.qa{font-size:12px;color:#c9a14a;margin-top:10px;letter-spacing:.5px}.qh{font-size:11px;color:#6b5f4f;margin-top:12px}#imov{position:fixed;inset:0;background:rgba(10,8,6,.94);z-index:60;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:12px;box-sizing:border-box}#imov img{max-width:100%;max-height:calc(100% - 30px);object-fit:contain;border-radius:10px}#imov .imx{color:#9b8f7f;font-size:12px;margin-top:10px}.bmain{letter-spacing:1.5px}.bsub{display:block;font-style:italic;font-size:13px;font-weight:500;opacity:.85;margin-top:4px;letter-spacing:0}body.home{padding-bottom:220px}body.home .dock{position:fixed;left:0;right:0;bottom:0;z-index:20;max-width:520px;margin:0 auto;padding:14px 16px calc(16px + env(safe-area-inset-bottom));background:#1a1410;box-shadow:0 -10px 24px rgba(0,0,0,.45);border-radius:18px 18px 0 0;box-sizing:border-box}body.home .dock .btn{padding:32px 18px;font-size:21px;border-radius:16px}body.home .dock .tq input{padding:16px 14px;font-size:17px}body.home .dock .tq button{font-size:17px;padding:0 20px}.wli{display:flex;align-items:center;gap:10px;background:#241c14;border-radius:10px;padding:10px 12px;margin-bottom:8px}.wlt{flex:1;font-size:13px}.wlt b{display:block;color:#e8dcc8}.wlt .muted{font-size:11px}.wls{font-size:18px;font-weight:700}.wlx{background:none;border:0;color:#8a7d6a;font-size:16px;padding:4px 6px}
.dws{text-align:center;font-size:19px;font-weight:700;padding:6px 0 2px}
.sw{display:block;font-size:11px;color:#8a7d6a;margin-top:2px}.dbg{font-size:11px;color:#6b5f4f;text-align:center;margin:16px 0 30px;line-height:1.5}.dbg b{color:#8a7d6a}.fix{display:block;margin:12px auto 0;background:#2a2118;border:1px solid #7b1e2b;color:#f0c987;border-radius:999px;padding:9px 16px;font-size:14px;font-weight:600}.fixf{text-align:left;margin-top:12px;background:#1d1711;border:1px solid #3a2f22;border-radius:12px;padding:12px}.fxh{font-size:12px;color:#9b8f7f;margin-bottom:8px}.fixf label{display:block;font-size:11px;color:#9b8f7f;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px}.fixf input{display:block;width:100%;margin-top:4px;background:#2a2118;border:1px solid #4a3d2a;color:#f5f0e8;border-radius:8px;padding:9px 10px;font-size:16px;text-transform:none}.rv{font-size:13px;color:#9b8f7f;text-align:center}.rv b{font-size:26px;color:#f5f0e8}.ratef input[type=range]{width:100%;accent-color:#c4425c;margin:6px 0 10px}.ratef textarea{display:block;width:100%;box-sizing:border-box;background:#2a2118;border:1px solid #4a3d2a;color:#f5f0e8;border-radius:8px;padding:9px 10px;font-size:16px;min-height:60px;margin-bottom:8px;font-family:inherit}.rtk{display:flex;justify-content:space-between;font-size:10px;color:#8a7d6a;margin-top:-8px;margin-bottom:10px}.fxgo{width:100%;background:#7b1e2b;border:0;color:#fff;border-radius:10px;padding:11px;font-size:15px;font-weight:600;margin-top:4px}
.summary{min-height:59px}.box{display:flex;flex-direction:column;justify-content:center;min-height:104px}.tags{min-height:70px;align-content:flex-start}.tn{min-height:110px}.wait{color:#6b5f4f;font-style:italic;font-weight:400}.bv.wait{font-size:20px}.tag.sk{color:#6b5f4f;min-width:70px;text-align:center}.ol{display:flex;flex-direction:column;gap:6px}.orow{display:flex;align-items:center;gap:12px;background:#241c14;border-radius:10px;padding:9px 12px;min-height:22px}.orow .os{width:14px;text-align:center;flex:none}.ot{font-size:12px;color:#9b8f7f;line-height:1.35}.ot b{display:block;font-size:13px;color:#e8dcc8;font-weight:600}.orow.sk .os,.orow.sk .ot{color:#6b5f4f}
.srch{color:#d9c7a7;font-size:14px;font-weight:600;padding:6px 0;animation:pl 1.6s ease-in-out infinite}.dot{display:inline-block;width:12px;height:12px;margin-right:6px;vertical-align:-1px;border:2px solid #6b5f4f;border-top-color:#d9c7a7;border-radius:50%;animation:sp .9s linear infinite}@keyframes pl{0%,100%{opacity:.55}50%{opacity:1}}@keyframes sp{to{transform:rotate(360deg)}}
.btns{display:flex;gap:10px}.btns label.btn{flex:1;font-size:16px;padding:16px 8px}label.btn.b2{background:#3a2f22}
.cel{display:inline-block;background:#1f3a24;color:#86efac;border-radius:999px;padding:3px 10px;font-size:12px;margin:0 0 10px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px}
.mc{position:relative;background:linear-gradient(160deg,#2a2118 0%,#1f1812 100%);border:1px solid #3a2f22;border-radius:14px;padding:12px 8px 10px;text-align:center;cursor:pointer}
.rk{position:absolute;top:6px;left:8px;font-size:12px;font-weight:700;color:#b5a892}.pr{position:absolute;top:6px;right:8px;font-size:12px;color:#d4c8b5}
.mr{position:relative;width:64px;height:64px;margin:6px auto 4px}.mr svg{transform:rotate(-90deg)}.mr .v{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:700}
.mcf{font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.4px;margin-bottom:4px}.mn{font-size:13px;font-weight:700;line-height:1.25}.mm{font-size:11px;color:#b5a892;margin-top:2px}
.bd{display:flex;flex-wrap:wrap;gap:4px;justify-content:center;margin-top:6px}.bd span{font-size:10px;border-radius:999px;padding:2px 7px;background:#2f261a;color:#e8dcc8}.bd .bv1{background:#3b2a07;color:#facc15}.bd .bc{background:#1f3a24;color:#86efac}.bd .br{background:#1e2a3a;color:#93c5fd}
.back{background:none;border:0;color:#b5a892;font-size:14px;padding:8px 0;cursor:pointer}

.dishq{margin:10px 0 0}.dishq button+button{padding:0 12px}.fw{font-size:11px;color:#9b8f7f;margin-top:4px;line-height:1.3}.bd .bf{background:#2f261a}</style></head><body><div class="hdr"><div class="logo" onclick="goHome()" style="cursor:pointer"><svg viewBox="23.7 28.3 54.4 54.4" width="70" height="70" aria-hidden="true"><g transform="translate(16.4 17.4) scale(1.05) rotate(-8 32 30)"><g transform="translate(32 41.5) scale(0.8) translate(-32 -41.5)"><path d="M16.6 18.9 L47 23.1 Q46 34 32 40.5 Q18 34 16.6 18.9Z" fill="#c4425c" opacity="0.9"/><path d="M24 33 Q31 39 40 31 Q34 37.5 30 37.5 Q26 37 24 33Z" fill="#7a141c" opacity="0.55"/><path d="M15.2 7.6 Q12.6 30 32 41.8 Q17 31 18.0 8.6 Z" fill="#f4efe4"/><path d="M48.8 7.4 Q51.4 34 32 41.8 Q47.6 32 46.8 8.4 Z" fill="#f4efe4"/><path d="M16 8 Q32 6.4 48 8" fill="none" stroke="#f4efe4" stroke-width="0.8" opacity="0.7"/><path d="M21 13.6 Q25 13.8 28.5 15.2 M33.5 15.2 Q38 10.6 42.5 14" fill="none" stroke="#f4efe4" stroke-width="2.6" stroke-linecap="round"/><path d="M21.5 27 Q25 25.7 28.5 27 M29 34.7 Q32.2 33.9 35 34.4" fill="none" stroke="#f4efe4" stroke-width="1.6" stroke-linecap="round"/><circle cx="38" cy="27" r="4.8" fill="#c9a14a" opacity="0.25"/><circle cx="38" cy="27" r="4.8" fill="none" stroke="#c9a14a" stroke-width="2.2"/><circle cx="38.4" cy="27.4" r="1.3" fill="#1a1410"/><path d="M42.6 29 Q46 34 43.4 39" fill="none" stroke="#c9a14a" stroke-width="0.9" stroke-dasharray="1.4 0.9"/></g><path d="M31.3 41 L32.9 41 L32.4 57 L31.8 57 Z" fill="#f4efe4"/><path d="M22.4 58.4 Q32 56.4 41.6 58 Q32 59.2 22.4 58.4 Z" fill="#f4efe4"/></g></svg><div><div class="lw">Winer</div><div class="lt">Drink discerningly.</div></div></div><details class="hm" id="hm" ontoggle="if(this.open){var c=document.getElementById('clink'),w=document.getElementById('wlink');document.getElementById('hmc').textContent=c?c.textContent:'▤ Your cellar';document.getElementById('hmw').textContent=w?w.textContent:'★ Wishlist';var l=document.getElementById('hml');if(l&&typeof IDX!=='undefined'&&IDX&&IDX.list)l.textContent='🍷 Wines tasted ('+IDX.list.length+')'}"><summary aria-label="Menu">☰</summary><div class="hmp"><label class="hmi hms" for="z">📷 SNAP IT</label><button class="hmi" id="hml" onclick="showList()">🍷 Wines tasted</button><button class="hmi" onclick="showTaste()">◔ Your taste</button><button class="hmi" id="hmc" onclick="showCellar()">▤ Your cellar</button><button class="hmi" id="hmw" onclick="showWish()">★ Wishlist</button><button class="hmi" onclick="showAch()">🏆 Achievements</button></div></details><script>(function(){var d=document.getElementById('hm');if(!d)return;document.addEventListener('click',function(e){if(d.open&&(!d.contains(e.target)||(e.target.closest&&e.target.closest('.hmi'))))d.open=false},true)})();</script><script>
// ---- Achievements (shared engine; each app supplies achDefs() and ACH_LEVELS) ----
var ACH_TIER=[['Bronze','#b07a45'],['Silver','#b8c0c8'],['Gold','#e2b33c'],['Platinum','#8fd3cf'],['Emerald','#5fc98a'],['Ruby','#e0607a'],['Diamond','#b9a7f5']];
var ACH_ROMAN=['I','II','III','IV','V','VI','VII'];
var ACH_LAST=null,ACH_T=null,ACH_BOOT=Date.now();
function achLs(k,d){try{return JSON.parse(localStorage.getItem(k)||'null')||d}catch(e){return d}}
function achLsSet(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}
function achEsc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function achNum(n){return Number(n).toLocaleString('en-US')}
function achDay(x){if(x==null||x==='')return null;var d;if(typeof x==='number')d=new Date(x);else{var s=String(x);d=/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s)?new Date(s+'T12:00:00'):new Date(s)}
  if(isNaN(d))return null;return Math.floor((d.getTime()-d.getTimezoneOffset()*60000)/86400000)}
function achDays(list){var m={};list.forEach(function(x){var k=achDay(x);if(k!=null)m[k]=(m[k]||0)+1});return m}
function achStreak(m){var ks=Object.keys(m).map(Number).sort(function(a,b){return a-b}),best=0,run=0,prev=null;ks.forEach(function(k){run=(prev!=null&&k===prev+1)?run+1:1;if(run>best)best=run;prev=k});return best}
function achMaxDay(m){var b=0;Object.keys(m).forEach(function(k){if(m[k]>b)b=m[k]});return b}
function achWeeks(m){var w={};Object.keys(m).forEach(function(k){w[Math.floor((Number(k)+3)/7)]=1});return Object.keys(w).length}
function achCount(list,fn){var n=0;list.forEach(function(x){if(fn(x))n++});return n}
function achUniq(list,fn){var m={};list.forEach(function(x){var k=fn(x);if(k!=null&&k!=='')m[String(k).toLowerCase()]=1});return Object.keys(m).length}
function achCompute(){var D;try{D=achDefs()}catch(e){return null}if(!D)return null;
  var pts=0,max=0,got=0;D.forEach(function(a){var v=Number(a.v)||0,t=0;a.t.forEach(function(x,i){if(v>=x)t=i+1});a.tier=t;a.val=v;a.next=t<a.t.length?a.t[t]:null;a.prev=t?a.t[t-1]:0;
    a.frac=a.next==null?1:Math.max(0,Math.min(1,v/a.next));pts+=t;max+=a.t.length;if(t)got++});
  var L=ACH_LEVELS,f=max?pts/max:0,li=0;L.forEach(function(l,i){if(f>=l[0])li=i});
  var nx=L[li+1],lp=Math.ceil(L[li][0]*max),np=nx?Math.ceil(nx[0]*max):max;
  return {defs:D,pts:pts,max:max,got:got,level:li,lname:L[li][1],licon:L[li][2],nextName:nx?nx[1]:null,lfrac:nx?(pts-lp)/Math.max(1,np-lp):1,toNext:nx?np-pts:0}}
// Remember when each tier was first reached; announce new ones (first run just records what you already have)
function achRefresh(){var r=achCompute();if(!r)return;ACH_LAST=r;var S=achLs('ach_v1',null),first=!S,now=Date.now(),fresh=[];S=S||{seen:now,u:{}};
  r.defs.forEach(function(a){var o=S.u[a.id]||{tier:0,t:{}};if(a.tier>o.tier){for(var i=o.tier+1;i<=a.tier;i++)o.t[i]=first?0:now;if(!first)fresh.push(a);o.tier=a.tier}S.u[a.id]=o});
  achLsSet('ach_v1',S);achBtn();if(fresh.length)achToast(fresh)}
function achSoon(){clearTimeout(ACH_T);var wait=Math.max(1200,6000-(Date.now()-ACH_BOOT));ACH_T=setTimeout(achRefresh,achLs('ach_v1',null)?1200:wait)}
function achBtnInner(){var r=ACH_LAST,S=achLs('ach_v1',null);if(!r||!S){var c=null;try{c=localStorage.getItem('ach_btn')}catch(e){}return c||'<span>🏆 Achievements</span>'}var nw=0;Object.keys(S.u).forEach(function(k){var t=S.u[k].t;Object.keys(t).forEach(function(i){if(t[i]>S.seen)nw++})});
  return '<span>🏆 Achievements</span><span class="acbn">Level '+(r.level+1)+' · '+achEsc(r.lname)+' · '+r.got+' of '+r.defs.length+' badges</span>'+(nw?'<span class="acdot"></span>':'')}
function achBtn(){var b=document.getElementById('achb'),h=achBtnInner();if(b)b.innerHTML=h;if(ACH_LAST)try{localStorage.setItem('ach_btn',h)}catch(e){}}document.addEventListener('DOMContentLoaded',function(){achBtn()});
function achToast(list){var a=list[list.length-1],e=document.createElement('div');e.className='actoast';
  e.innerHTML='<span class="acti">'+achMedal(a,false,44)+'</span><span><b>Achievement unlocked</b><br>'+achEsc(a.nm)+(a.t.length>1?' '+ACH_ROMAN[a.tier-1]:'')+(list.length>1?' <span class="acmu">+'+(list.length-1)+' more</span>':'')+'</span>';
  e.onclick=function(){e.remove();achOpen()};document.body.appendChild(e);setTimeout(function(){e.classList.add('acin')},20);setTimeout(function(){e.remove()},5200)}
function achMedal(a,big,px){var t=a.tier,one=a.t.length===1,lk=!t,c=t?(one?'#e2b33c':ACH_TIER[Math.min(t,7)-1][1]):'#4a3c2e',sz=px||(big?64:56),k='acc'+(++ACH_UID),art=ACH_ART[a.secret&&!t?'secret':a.id]||'';
  return '<div class="acm" style="width:'+sz+'px;height:'+sz+'px"><svg width="'+sz+'" height="'+sz+'" viewBox="0 0 64 64">'+achSvg(art,c,lk,k)+'</svg>'+(t&&!one&&!px?'<i class="acr">'+ACH_ROMAN[t-1]+'</i>':'')+'</div>'}
function achRow(a,S){var t=a.tier,o=S.u[a.id]||{t:{}},when=o.t[t],isNew=t&&when&&when>S.seen,hid=a.secret&&!t;
  var gn=a.next==null?a.t[a.t.length-1]:a.next,goal=hid?'Keep exploring to find this one.':(a.next==null&&a.t.length>1?'Maxed out. ':'')+a.d.replace('{n}',achNum(gn)).replace(/[{]s[}]/g,gn===1?'':'s');
  var pips='';for(var i=0;i<a.t.length;i++)pips+='<i class="'+(i<t?'on':'')+'" style="'+(i<t?'background:'+ACH_TIER[i][1]:'')+'"></i>';
  return '<div class="acrow'+(t?'':' acoff')+'">'+achMedal(a)+'<div class="acb"><div class="acn">'+(hid?'Secret':achEsc(a.nm))+(t?' <span class="actn" style="color:'+(a.t.length===1?'#e2b33c':ACH_TIER[Math.min(t,7)-1][1])+'">'+(a.t.length===1?'Earned':ACH_TIER[Math.min(t,7)-1][0])+'</span>':'')+(isNew?' <span class="acnew">NEW</span>':'')+'</div>'+
    (hid||!ACH_TAG[a.id]?'':'<div class="actg">'+achEsc(ACH_TAG[a.id])+'</div>')+'<div class="acd">'+achEsc(goal)+'</div>'+(a.next!=null&&!hid?'<div class="acbar"><span style="width:'+Math.round(a.frac*100)+'%"></span></div><div class="acv">'+achNum(Math.min(a.val,a.next))+' / '+achNum(a.next)+'</div>':'')+
    (hid?'':'<div class="acp">'+pips+'</div>')+'</div></div>'}
function achHtml(){var r=achCompute();if(!r)return '<div class="acwrap"><div class="acd">Your data is still loading. Try again in a moment.</div></div>';ACH_LAST=r;
  var S=achLs('ach_v1',{seen:0,u:{}}),L=ACH_LEVELS,h='<div class="acwrap"><div class="achd"><div class="aclv">'+r.licon+'</div><div class="acb"><div class="acsub">Level '+(r.level+1)+' of '+L.length+'</div><div class="aclname">'+achEsc(r.lname)+'</div>'+
    '<div class="acbar acbig"><span style="width:'+Math.round(r.lfrac*100)+'%"></span></div><div class="acv">'+(r.nextName?r.toNext+' more tier'+(r.toNext===1?'':'s')+' to '+achEsc(r.nextName):'Top level reached')+'</div></div></div>'+
    '<div class="acstats"><div><b>'+r.got+'</b><span>of '+r.defs.length+' badges</span></div><div><b>'+r.pts+'</b><span>of '+r.max+' tiers</span></div><div><b>'+achCount(r.defs,function(a){return a.tier===a.t.length})+'</b><span>maxed out</span></div></div>';
  var near=r.defs.filter(function(a){return a.next!=null&&!(a.secret&&!a.tier)&&a.val>0}).sort(function(a,b){return b.frac-a.frac}).slice(0,3);
  if(near.length)h+='<div class="acsec">Almost there</div>'+near.map(function(a){return achRow(a,S)}).join('');
  var cats=[];r.defs.forEach(function(a){if(cats.indexOf(a.cat)<0)cats.push(a.cat)});
  cats.forEach(function(c){var A=r.defs.filter(function(a){return a.cat===c});h+='<div class="acsec">'+achEsc(c)+' <span class="acmu">'+achCount(A,function(a){return a.tier})+'/'+A.length+'</span></div>'+A.map(function(a){return achRow(a,S)}).join('')});
  h+='<div class="acfoot">Tiers go Bronze, Silver, Gold, Platinum, Emerald, Ruby, Diamond.</div></div>';
  S.seen=Date.now();achLsSet('ach_v1',S);setTimeout(achBtn,0);return h}
var ACH_ART={rated:'<g transform="rotate(-10 32 34)"><path d="M20 22 L44 25 Q43 37 32 42 Q21 37 20 22Z" fill="#c4425c" opacity=".9"/><path d="M18.0 8.0Q15.0 32.0 32.0 44.0Q11.8 33.2 16.9 8.4Z" fill="#f4efe4"/><path d="M46.0 8.0Q49.0 34.0 32.0 44.0Q52.2 35.2 47.1 8.4Z" fill="#f4efe4"/><path d="M31.3 43h1.6l-.5 13h-.6z" fill="#f4efe4"/><path d="M22.0 58.0Q32.0 56.0 42.0 58.0Q32.0 57.4 22.0 58.5Z" fill="#f4efe4"/></g><path d="M8 26q-3-6 2-11M54 24q4-6-1-12" stroke="#c9a14a" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/><path d="M6 33q-2-3 1-6M57 31q2-3-1-6" stroke="#c9a14a" stroke-width="1.2" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="0.7"/>',snaps:'<path d="M12 24H52V50H12Z" fill="#c4425c" opacity="0.9" transform="translate(1.5 1.2)"/><path d="M11.0 23.0Q17.0 24.2 23.0 23.0Q17.0 26.8 11.0 23.9Z" fill="#f4efe4"/><path d="M23.0 23.0Q25.6 20.5 26.0 17.0Q27.9 21.7 23.8 23.4Z" fill="#f4efe4"/><path d="M26.0 17.0Q32.0 18.2 38.0 17.0Q32.0 20.8 26.0 17.9Z" fill="#f4efe4"/><path d="M38.0 17.0Q38.4 20.5 41.0 23.0Q36.1 21.7 37.2 17.4Z" fill="#f4efe4"/><path d="M41.0 23.0Q47.0 24.2 53.0 23.0Q47.0 26.8 41.0 23.9Z" fill="#f4efe4"/><path d="M53.0 23.0Q51.8 36.5 53.0 50.0Q49.2 36.5 52.1 23.0Z" fill="#f4efe4"/><path d="M53.0 50.0Q32.0 48.8 11.0 50.0Q32.0 46.2 53.0 49.1Z" fill="#f4efe4"/><path d="M11.0 50.0Q12.2 36.5 11.0 23.0Q14.8 36.5 11.9 50.0Z" fill="#f4efe4"/><path d="M41.0 36.0Q41.0 45.0 32.0 45.0Q39.2 43.2 40.4 35.4Z" fill="#f4efe4"/><path d="M32.0 45.0Q23.0 45.0 23.0 36.0Q24.5 43.5 32.5 44.5Z" fill="#f4efe4"/><path d="M23.0 36.0Q23.0 27.0 32.0 27.0Q24.8 28.8 23.6 36.6Z" fill="#f4efe4"/><path d="M32.0 27.0Q41.0 27.0 41.0 36.0Q39.5 28.5 31.5 27.5Z" fill="#f4efe4"/><circle cx="32" cy="36" r="6" fill="#1a1410"/><circle cx="29.5" cy="33.5" r="1.6" fill="#f4efe4"/><path d="M44 26h6v4h-6z" fill="#c9a14a"/><path d="M50 12l-3 5M56 16l-5 3M46 10v5" stroke="#c9a14a" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/>',notes:'<path d="M50 8C37 12 25 24 20 42c8-6 21-16 30-34z" fill="#c4425c" opacity="0.9" transform="translate(1 1)"/><path d="M50.0 8.0Q30.0 16.0 20.0 42.0Q28.1 14.3 49.3 7.4Z" fill="#f4efe4"/><path d="M50.0 8.0Q44.0 28.0 21.0 41.0Q45.5 29.3 50.5 8.5Z" fill="#f4efe4"/><path d="M24.0 36.0Q34.7 26.2 44.0 15.0Q35.6 27.0 24.3 36.3Z" fill="#f4efe4"/><path d="M20 42l-4 9" stroke="#c9a14a" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/><path d="M10 56q10 3 22-1" stroke="#c4425c" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/><circle cx="36" cy="54" r="1.8" fill="#c4425c"/>',countries:'<path d="M17 25q6-6 11-1q2 5-3 7q-4 1-3 8q-5-3-5-14zM35 18q8 1 11 7q-3 3-8 0q-3 1-3-7zM36 35q6-1 9 4q-1 7-7 9q-2-5-1-8q-3-2-1-5z" fill="#c4425c" opacity="0.9" transform="translate(1.5 1)"/><path d="M13.0 30.0Q14.0 12.0 33.0 13.0Q15.9 14.3 13.7 30.8Z" fill="#f4efe4"/><path d="M33.0 13.0Q52.0 15.0 51.0 34.0Q49.7 17.0 32.2 13.7Z" fill="#f4efe4"/><path d="M51.0 34.0Q49.0 53.0 31.0 53.0Q46.9 50.8 50.3 33.2Z" fill="#f4efe4"/><path d="M31.0 53.0Q12.0 51.0 13.0 30.0Q14.4 49.2 31.8 52.4Z" fill="#f4efe4"/><path d="M46 4c-3.2 0-5.4 2.4-5.4 5.4c0 3.8 5.4 9 5.4 9s5.4-5.2 5.4-9c0-3-2.2-5.4-5.4-5.4z" fill="#c9a14a"/><circle cx="46" cy="9.4" r="1.8" fill="#1a1410"/><path d="M10 58q10-6 22-2" stroke="#f4efe4" stroke-width="1" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="0.6" stroke-dasharray="2 2"/>',regions:'<path d="M24 14L40 19V53L24 48Z" fill="#c4425c" opacity="0.9" transform="translate(1.5 1.2)"/><path d="M9.0 19.0Q16.9 17.6 24.0 14.0Q17.6 19.9 9.3 19.8Z" fill="#f4efe4"/><path d="M24.0 14.0Q31.6 17.6 40.0 19.0Q30.9 19.9 23.7 14.8Z" fill="#f4efe4"/><path d="M40.0 19.0Q47.9 17.6 55.0 14.0Q48.6 19.9 40.3 19.8Z" fill="#f4efe4"/><path d="M55.0 14.0Q53.8 31.0 55.0 48.0Q51.4 31.0 54.2 14.0Z" fill="#f4efe4"/><path d="M55.0 48.0Q47.1 49.4 40.0 53.0Q46.4 47.1 54.7 47.2Z" fill="#f4efe4"/><path d="M40.0 53.0Q32.4 49.4 24.0 48.0Q33.1 47.1 40.3 52.2Z" fill="#f4efe4"/><path d="M24.0 48.0Q16.1 49.4 9.0 53.0Q15.4 47.1 23.7 47.2Z" fill="#f4efe4"/><path d="M9.0 53.0Q10.2 36.0 9.0 19.0Q12.6 36.0 9.8 53.0Z" fill="#f4efe4"/><path d="M24.0 15.0Q24.0 31.0 24.0 47.0Q22.4 31.0 23.4 15.0Z" fill="#f4efe4"/><path d="M40.0 20.0Q40.0 36.0 40.0 52.0Q38.4 36.0 39.4 20.0Z" fill="#f4efe4"/><path d="M14 42q6-9 12-5t10-6 12-9" stroke="#c9a14a" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1" stroke-dasharray="2.5 2"/><path d="M45 19l3.5 3.5m0-3.5l-3.5 3.5" stroke="#c4425c" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/>',areas:'<path d="M32 52s-13-13-13-23a13 13 0 0 1 26 0c0 10-13 23-13 23z" fill="#c4425c" opacity="0.9" transform="translate(1.5 1.2)"/><path d="M32.0 53.0Q18.0 40.0 19.0 26.0Q20.3 38.9 32.8 52.6Z" fill="#f4efe4"/><path d="M19.0 26.0Q21.0 14.0 32.0 14.0Q22.8 15.9 19.6 26.7Z" fill="#f4efe4"/><path d="M32.0 14.0Q44.0 15.0 45.0 27.0Q42.2 16.8 31.4 14.6Z" fill="#f4efe4"/><path d="M45.0 27.0Q45.0 40.0 32.0 53.0Q42.9 38.9 44.2 26.6Z" fill="#f4efe4"/><path d="M37.0 28.0Q37.0 33.0 32.0 33.0Q35.7 31.7 36.6 27.6Z" fill="#f4efe4"/><path d="M32.0 33.0Q27.0 33.0 27.0 28.0Q28.0 32.0 32.4 32.6Z" fill="#f4efe4"/><path d="M27.0 28.0Q27.0 23.0 32.0 23.0Q28.3 24.3 27.4 28.4Z" fill="#f4efe4"/><path d="M32.0 23.0Q37.0 23.0 37.0 28.0Q36.0 24.0 31.6 23.4Z" fill="#f4efe4"/><path d="M14 58q9-3 18 0t18 0" stroke="#c9a14a" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/><path d="M18 61q7-2 14 0" stroke="#c9a14a" stroke-width="1.2" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="0.6"/>',grapes:'<circle cx="23.8" cy="25.2" r="5.2" fill="#c4425c" opacity=".9"/><circle cx="34.3" cy="25.2" r="5.2" fill="#c4425c" opacity=".9"/><circle cx="44.8" cy="25.2" r="5.2" fill="#c4425c" opacity=".9"/><circle cx="29.1" cy="34.2" r="5.2" fill="#c4425c" opacity=".9"/><circle cx="39.5" cy="34.2" r="5.2" fill="#c4425c" opacity=".9"/><circle cx="34.3" cy="43.2" r="5.2" fill="#c4425c" opacity=".9"/><path d="M27.7 24.0Q27.7 29.2 22.5 29.2Q26.6 28.1 27.3 23.6Z" fill="#f4efe4"/><path d="M22.5 29.2Q17.3 29.2 17.3 24.0Q18.2 28.3 22.8 28.9Z" fill="#f4efe4"/><path d="M17.3 24.0Q17.3 18.8 22.5 18.8Q18.4 19.9 17.7 24.4Z" fill="#f4efe4"/><path d="M38.2 24.0Q38.2 29.2 33.0 29.2Q37.1 28.1 37.8 23.6Z" fill="#f4efe4"/><path d="M33.0 29.2Q27.8 29.2 27.8 24.0Q28.7 28.3 33.3 28.9Z" fill="#f4efe4"/><path d="M27.8 24.0Q27.8 18.8 33.0 18.8Q28.9 19.9 28.2 24.4Z" fill="#f4efe4"/><path d="M48.7 24.0Q48.7 29.2 43.5 29.2Q47.6 28.1 48.3 23.6Z" fill="#f4efe4"/><path d="M43.5 29.2Q38.3 29.2 38.3 24.0Q39.2 28.3 43.8 28.9Z" fill="#f4efe4"/><path d="M38.3 24.0Q38.3 18.8 43.5 18.8Q39.4 19.9 38.7 24.4Z" fill="#f4efe4"/><path d="M33.0 33.0Q33.0 38.2 27.8 38.2Q31.9 37.1 32.6 32.6Z" fill="#f4efe4"/><path d="M27.8 38.2Q22.6 38.2 22.6 33.0Q23.5 37.3 28.1 37.9Z" fill="#f4efe4"/><path d="M22.6 33.0Q22.6 27.8 27.8 27.8Q23.7 28.9 23.0 33.4Z" fill="#f4efe4"/><path d="M43.4 33.0Q43.4 38.2 38.2 38.2Q42.3 37.1 43.0 32.6Z" fill="#f4efe4"/><path d="M38.2 38.2Q33.0 38.2 33.0 33.0Q33.9 37.3 38.5 37.9Z" fill="#f4efe4"/><path d="M33.0 33.0Q33.0 27.8 38.2 27.8Q34.1 28.9 33.4 33.4Z" fill="#f4efe4"/><path d="M38.2 42.0Q38.2 47.2 33.0 47.2Q37.1 46.1 37.8 41.6Z" fill="#f4efe4"/><path d="M33.0 47.2Q27.8 47.2 27.8 42.0Q28.7 46.3 33.3 46.9Z" fill="#f4efe4"/><path d="M27.8 42.0Q27.8 36.8 33.0 36.8Q28.9 37.9 28.2 42.4Z" fill="#f4efe4"/><path d="M33.0 18.0Q38.1 14.7 40.0 9.0Q39.7 16.0 33.6 18.4Z" fill="#f4efe4"/><path d="M38 12q8-6 15-1q-6 6-15 1z" fill="#c9a14a" opacity="1" transform="translate(0 0)"/>',span:'<path d="M14 50V30q0-17 18-17t18 17v20z" fill="#c4425c" opacity="0.9" transform="translate(1.5 1.2)"/><path d="M14.0 50.0Q12.0 14.0 32.0 13.0Q14.5 15.2 14.9 50.4Z" fill="#f4efe4"/><path d="M32.0 13.0Q52.0 14.0 50.0 50.0Q49.5 15.2 31.1 13.4Z" fill="#f4efe4"/><path d="M10.0 52.0Q32.0 52.0 54.0 52.0Q32.0 54.2 10.0 52.8Z" fill="#f4efe4"/><path d="M41.5 31.0Q41.5 40.5 32.0 40.5Q39.9 38.9 41.0 30.5Z" fill="#f4efe4"/><path d="M32.0 40.5Q22.5 40.5 22.5 31.0Q23.7 39.3 32.4 40.1Z" fill="#f4efe4"/><path d="M22.5 31.0Q22.5 21.5 32.0 21.5Q24.1 23.1 23.0 31.5Z" fill="#f4efe4"/><path d="M32.0 21.5Q41.5 21.5 41.5 31.0Q40.3 22.7 31.6 21.9Z" fill="#f4efe4"/><circle cx="32" cy="31" r="8" fill="#1a1410" opacity=".6"/><path d="M32 31v-6M32 31l4.5 3" stroke="#c9a14a" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/><circle cx="32" cy="31" r="1.3" fill="#c9a14a"/>',old:'<path d="M11 24L32 11l21 13z" fill="#c4425c" opacity="0.9" transform="translate(1.2 1)"/><path d="M9.0 24.0Q21.1 18.0 32.0 10.0Q22.5 20.2 9.5 24.8Z" fill="#f4efe4"/><path d="M32.0 10.0Q42.9 18.0 55.0 24.0Q41.5 20.2 31.5 10.8Z" fill="#f4efe4"/><path d="M10.0 25.0Q32.0 25.0 54.0 25.0Q32.0 27.0 10.0 25.7Z" fill="#f4efe4"/><path d="M15.0 29.0Q14.8 37.5 15.3 46.0Q12.4 37.5 14.2 29.0Z" fill="#f4efe4"/><path d="M24.0 29.0Q23.8 37.5 24.3 46.0Q21.4 37.5 23.2 29.0Z" fill="#f4efe4"/><path d="M33.0 29.0Q32.8 37.5 33.3 46.0Q30.4 37.5 32.2 29.0Z" fill="#f4efe4"/><path d="M42.0 29.0Q41.8 37.5 42.3 46.0Q39.4 37.5 41.2 29.0Z" fill="#f4efe4"/><path d="M50.0 29.0Q49.8 37.5 50.3 46.0Q47.4 37.5 49.2 29.0Z" fill="#f4efe4"/><path d="M9.0 48.0Q32.0 48.0 55.0 48.0Q32.0 50.4 9.0 48.8Z" fill="#f4efe4"/><path d="M6.0 53.0Q32.0 53.0 58.0 53.0Q32.0 55.0 6.0 53.7Z" fill="#f4efe4"/>',napa:'<path d="M6 52L24 20l9 14 7-10 18 28z" fill="#c4425c" opacity="0.9" transform="translate(1.5 1.2)"/><path d="M6.0 52.0Q16.0 36.6 24.0 20.0Q18.3 37.9 6.8 52.4Z" fill="#f4efe4"/><path d="M24.0 20.0Q27.5 27.6 33.0 34.0Q25.3 29.1 23.2 20.5Z" fill="#f4efe4"/><path d="M33.0 34.0Q37.5 29.7 40.0 24.0Q39.6 31.2 33.7 34.5Z" fill="#f4efe4"/><path d="M40.0 24.0Q48.0 38.6 58.0 52.0Q45.8 40.1 39.2 24.5Z" fill="#f4efe4"/><path d="M20.0 27.0Q23.6 27.5 27.0 26.0Q23.8 28.9 20.1 27.5Z" fill="#f4efe4"/><path d="M8 57q12-4 24 0t24 0M12 61q10-3 20 0" stroke="#c9a14a" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/><circle cx="50" cy="13" r="3.6" fill="#c9a14a"/>',paso:'<circle cx="32" cy="34" r="11" fill="#c9a14a" opacity=".9"/><path d="M32 12v6M16 19l4 4M48 19l-4 4M9 33h5M50 33h5" stroke="#f4efe4" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/><path d="M4 56l14-15 10 8 9-11 23 18z" fill="#c4425c" opacity="0.9" transform="translate(0 0)"/><path d="M4.0 56.0Q11.9 49.3 18.0 41.0Q13.6 51.0 4.6 56.6Z" fill="#f4efe4"/><path d="M18.0 41.0Q22.3 45.9 28.0 49.0Q20.8 47.8 17.5 41.7Z" fill="#f4efe4"/><path d="M28.0 49.0Q33.4 44.3 37.0 38.0Q35.3 45.8 28.7 49.5Z" fill="#f4efe4"/><path d="M37.0 38.0Q47.8 47.9 60.0 56.0Q46.3 49.8 36.5 38.7Z" fill="#f4efe4"/><path d="M8 60q12-3 24 0t24 0" stroke="#c9a14a" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/>',pinot:'<circle cx="24" cy="43" r="8.5" fill="#c4425c" opacity=".9"/><circle cx="41" cy="42" r="8.5" fill="#7a141c" opacity=".95"/><path d="M31.5 42.0Q31.5 50.5 23.0 50.5Q29.9 48.9 31.0 41.5Z" fill="#f4efe4"/><path d="M23.0 50.5Q14.5 50.5 14.5 42.0Q15.7 49.3 23.4 50.1Z" fill="#f4efe4"/><path d="M14.5 42.0Q14.5 33.5 23.0 33.5Q16.1 35.1 15.0 42.5Z" fill="#f4efe4"/><path d="M48.5 41.0Q48.5 49.5 40.0 49.5Q46.9 47.9 48.0 40.5Z" fill="#f4efe4"/><path d="M40.0 49.5Q31.5 49.5 31.5 41.0Q32.7 48.3 40.4 49.1Z" fill="#f4efe4"/><path d="M31.5 41.0Q31.5 32.5 40.0 32.5Q33.1 34.1 32.0 41.5Z" fill="#f4efe4"/><path d="M24.0 34.0Q28.0 18.0 40.0 10.0Q29.5 19.0 24.5 34.3Z" fill="#f4efe4"/><path d="M40.0 33.0Q39.0 20.0 40.0 10.0Q40.8 20.0 40.6 33.0Z" fill="#f4efe4"/><path d="M40 10q9-6 15 1q-8 5-15-1z" fill="#c9a14a" opacity="1" transform="translate(0 0)"/>',zin:'<path d="M32 52c-9 0-13-6-12-13c1-5 4-7 5-12c2 2 3 5 3 8c2-4 2-10 0-15c8 4 14 11 14 20c0 7-4 12-10 12z" fill="#c4425c" opacity="0.9" transform="translate(1.5 1.2)"/><path d="M31.0 53.0Q16.0 46.0 24.0 28.0Q18.5 45.3 31.9 52.8Z" fill="#f4efe4"/><path d="M24.0 28.0Q26.0 34.0 28.0 35.0Q24.8 34.7 23.6 28.2Z" fill="#f4efe4"/><path d="M28.0 35.0Q31.0 26.0 27.0 13.0Q33.4 25.9 28.8 35.0Z" fill="#f4efe4"/><path d="M27.0 13.0Q47.0 24.0 40.0 44.0Q44.6 25.0 26.2 13.4Z" fill="#f4efe4"/><path d="M40.0 44.0Q38.0 52.0 31.0 53.0Q36.6 50.6 39.5 43.5Z" fill="#f4efe4"/><circle cx="29" cy="45" r="2.6" fill="#c9a14a"/><circle cx="34" cy="45" r="2.6" fill="#c9a14a"/><circle cx="31.5" cy="49.4" r="2.6" fill="#c9a14a"/>',mosel:'<path d="M32 22c-4-4-16-4-17 9c-1 13 8 23 13 23c2 0 3-1 4-1s2 1 4 1c5 0 14-10 13-23c-1-13-13-13-17-9z" fill="#9bb35a" opacity="0.9" transform="translate(1.5 1.2)"/><path d="M32.0 22.0Q14.0 12.0 16.0 36.0Q12.3 10.0 31.4 21.3Z" fill="#f4efe4"/><path d="M16.0 36.0Q20.0 54.0 32.0 53.0Q18.1 55.8 15.3 36.6Z" fill="#f4efe4"/><path d="M32.0 53.0Q46.0 54.0 48.0 34.0Q47.8 55.5 32.6 53.5Z" fill="#f4efe4"/><path d="M48.0 34.0Q48.0 14.0 32.0 22.0Q49.4 12.1 48.5 33.3Z" fill="#f4efe4"/><path d="M32.0 22.0Q34.5 17.3 35.0 12.0Q36.4 17.9 32.7 22.2Z" fill="#f4efe4"/><path d="M35 15q6-6 12-2q-6 6-12 2z" fill="#c9a14a" opacity="1" transform="translate(0 0)"/>',bench:'<path d="M12 46L9 20l12 10 11-16 11 16 12-10-3 26z" fill="#c9a14a" opacity="0.9" transform="translate(1.5 1.2)"/><path d="M12.0 46.0Q11.7 32.9 9.0 20.0Q14.1 32.6 12.8 45.9Z" fill="#f4efe4"/><path d="M9.0 20.0Q14.2 25.9 21.0 30.0Q12.7 27.8 8.5 20.6Z" fill="#f4efe4"/><path d="M21.0 30.0Q27.5 22.7 32.0 14.0Q29.5 24.0 21.7 30.5Z" fill="#f4efe4"/><path d="M32.0 14.0Q36.5 22.7 43.0 30.0Q34.5 24.0 31.3 14.5Z" fill="#f4efe4"/><path d="M43.0 30.0Q49.8 25.9 55.0 20.0Q51.3 27.8 43.5 30.6Z" fill="#f4efe4"/><path d="M55.0 20.0Q52.3 32.9 52.0 46.0Q49.9 32.6 54.2 19.9Z" fill="#f4efe4"/><path d="M52.0 46.0Q32.0 44.8 12.0 46.0Q32.0 42.4 52.0 45.2Z" fill="#f4efe4"/><path d="M11.0 51.0Q32.0 51.0 53.0 51.0Q32.0 53.6 11.0 51.9Z" fill="#f4efe4"/><circle cx="32" cy="37" r="3" fill="#c4425c"/><circle cx="21" cy="40" r="2" fill="#c4425c"/><circle cx="43" cy="40" r="2" fill="#c4425c"/>',perfect:'<text x="32" y="40" text-anchor="middle" font-family="Georgia,serif" font-style="italic" font-weight="700" font-size="22" fill="#f4efe4">100</text><path d="M10.0 46.0Q32.0 52.0 54.0 43.0Q32.2 54.6 10.1 46.9Z" fill="#c4425c"/><path d="M13.0 52.0Q32.0 56.0 50.0 50.0Q32.1 58.0 13.0 52.7Z" fill="#c4425c"/>',tough:'<path d="M12 22 Q20 20 27 24" stroke="#f4efe4" stroke-width="3.6" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/><path d="M35 20 Q43 7 53 15" stroke="#f4efe4" stroke-width="3.6" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/><circle cx="20" cy="32" r="2" fill="#f4efe4"/><circle cx="43" cy="31" r="8.5" fill="#c9a14a" opacity=".25"/><circle cx="43" cy="31" r="8.5" fill="none" stroke="#c9a14a" stroke-width="3"/><circle cx="43.6" cy="31.6" r="2.2" fill="#f4efe4"/><path d="M51 35q5 8 1 17" stroke="#c9a14a" stroke-width="1.2" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1" stroke-dasharray="2 1.4"/><path d="M22.0 46.0Q30.0 43.0 39.0 46.0Q30.0 45.0 22.0 46.7Z" fill="#f4efe4"/><text x="10" y="58" font-family="Georgia,serif" font-style="italic" font-weight="700" font-size="10" fill="#c4425c">2.5</text>',gem:'<path d="M12 25l9-11h22l9 11-20 26z" fill="#c4425c" opacity="0.9" transform="translate(1.5 1.2)"/><path d="M12.0 25.0Q17.4 20.3 21.0 14.0Q19.4 21.9 12.7 25.6Z" fill="#f4efe4"/><path d="M21.0 14.0Q32.0 15.2 43.0 14.0Q32.0 17.8 21.0 14.9Z" fill="#f4efe4"/><path d="M43.0 14.0Q46.6 20.3 52.0 25.0Q44.6 21.9 42.3 14.6Z" fill="#f4efe4"/><path d="M52.0 25.0Q41.0 37.3 32.0 51.0Q39.0 35.7 51.3 24.4Z" fill="#f4efe4"/><path d="M32.0 51.0Q23.0 37.3 12.0 25.0Q25.0 35.7 32.7 50.4Z" fill="#f4efe4"/><path d="M12.0 25.0Q32.0 25.0 52.0 25.0Q32.0 26.6 12.0 25.6Z" fill="#f4efe4"/><path d="M21 14l5 11 6-11 6 11 5-11M26 25l6 26 6-26" stroke="#f4efe4" stroke-width="1" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="0.7"/><path d="M50 6l1.2 2.6 2.6 1.2-2.6 1.2L50 13.6l-1.2-2.6-2.6-1.2 2.6-1.2z" fill="#c9a14a"/>',open:'<circle cx="33.5" cy="33.5" r="18" fill="#c9a14a" opacity=".85"/><path d="M50.0 32.0Q50.0 50.0 32.0 50.0Q48.0 48.0 49.3 31.3Z" fill="#f4efe4"/><path d="M32.0 50.0Q14.0 50.0 14.0 32.0Q15.6 48.4 32.6 49.4Z" fill="#f4efe4"/><path d="M14.0 32.0Q14.0 14.0 32.0 14.0Q16.0 16.0 14.7 32.7Z" fill="#f4efe4"/><path d="M32.0 14.0Q50.0 14.0 50.0 32.0Q48.4 15.6 31.4 14.6Z" fill="#f4efe4"/><path d="M22 28q10-10 20 0" stroke="#1a1410" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/><circle cx="26" cy="39" r="2.4" fill="#1a1410"/><circle cx="38" cy="39" r="2.4" fill="#1a1410"/>',streak:'<path d="M37.0 7.0L17.0 35.0L30.0 35.0L26.0 57.0L47.0 27.0L34.0 27.0Z" fill="#c9a14a" opacity="0.9" transform="translate(1.5 1.2)"/><path d="M37.0 7.0Q26.0 20.3 17.0 35.0Q24.1 18.9 36.3 6.5Z" fill="#f4efe4"/><path d="M17.0 35.0Q23.5 36.2 30.0 35.0Q23.5 38.6 17.0 35.8Z" fill="#f4efe4"/><path d="M30.0 35.0Q26.8 45.8 26.0 57.0Q24.5 45.4 29.2 34.8Z" fill="#f4efe4"/><path d="M26.0 57.0Q37.5 42.7 47.0 27.0Q39.4 44.1 26.7 57.5Z" fill="#f4efe4"/><path d="M47.0 27.0Q40.5 25.8 34.0 27.0Q40.5 23.4 47.0 26.2Z" fill="#f4efe4"/><path d="M34.0 27.0Q36.7 17.2 37.0 7.0Q39.1 17.5 34.8 27.1Z" fill="#f4efe4"/>',night:'<path d="M12 55l10-28 18 18z" fill="#c4425c" opacity="0.9" transform="translate(1.5 1.2)"/><path d="M12.0 55.0Q18.1 41.4 22.0 27.0Q20.6 42.3 12.9 55.3Z" fill="#f4efe4"/><path d="M22.0 27.0Q30.2 36.8 40.0 45.0Q28.3 38.7 21.4 27.6Z" fill="#f4efe4"/><path d="M40.0 45.0Q25.6 48.9 12.0 55.0Q24.7 46.4 39.7 44.1Z" fill="#f4efe4"/><path d="M16 46l4 4M19 38l7 7" stroke="#f4efe4" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/><path d="M28 24q2-8 8-10M38 31q8-2 12 2M44 22l8-6" stroke="#c9a14a" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/><circle cx="46" cy="12" r="2.2" fill="#c4425c"/><circle cx="52" cy="28" r="2" fill="#f4efe4"/><circle cx="26" cy="12" r="1.8" fill="#c9a14a"/><rect x="40" y="38" width="4" height="4" fill="#c9a14a" transform="rotate(20 42 40)"/>',weeks:'<path d="M12 26H52V52H12Z" fill="#c4425c" opacity="0.25" transform="translate(1 1)"/><path d="M12 16H52V26H12Z" fill="#c4425c" opacity="0.9" transform="translate(1.5 1.2)"/><path d="M12.0 16.0Q32.0 17.2 52.0 16.0Q32.0 19.8 12.0 16.9Z" fill="#f4efe4"/><path d="M52.0 16.0Q50.8 34.0 52.0 52.0Q48.2 34.0 51.1 16.0Z" fill="#f4efe4"/><path d="M52.0 52.0Q32.0 50.8 12.0 52.0Q32.0 48.2 52.0 51.1Z" fill="#f4efe4"/><path d="M12.0 52.0Q13.2 34.0 12.0 16.0Q15.8 34.0 12.9 52.0Z" fill="#f4efe4"/><path d="M12.0 26.0Q32.0 26.0 52.0 26.0Q32.0 27.8 12.0 26.6Z" fill="#f4efe4"/><path d="M21.0 11.0Q21.0 15.5 21.0 20.0Q18.6 15.5 20.2 11.0Z" fill="#f4efe4"/><path d="M43.0 11.0Q43.0 15.5 43.0 20.0Q40.6 15.5 42.2 11.0Z" fill="#f4efe4"/><path d="M22 40l6 6 12-12" stroke="#c9a14a" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/>',stock:'<path d="M26 56V32q0-5 4-8V14h4v10q4 3 4 8v24z" fill="#c4425c" opacity="0.9" transform="translate(1.5 1.2)"/><path d="M26.0 56.0Q24.0 30.0 30.0 24.0Q26.4 30.3 26.8 56.1Z" fill="#f4efe4"/><path d="M30.0 24.0Q30.0 19.0 30.0 14.0Q32.0 19.0 30.7 24.0Z" fill="#f4efe4"/><path d="M34.0 14.0Q34.0 19.0 34.0 24.0Q32.0 19.0 33.3 14.0Z" fill="#f4efe4"/><path d="M34.0 24.0Q40.0 30.0 38.0 56.0Q37.6 30.3 33.2 24.1Z" fill="#f4efe4"/><path d="M26.0 56.0Q32.0 56.0 38.0 56.0Q32.0 58.0 26.0 56.7Z" fill="#f4efe4"/><rect x="29" y="11" width="6" height="6" fill="#c9a14a"/><rect x="27.5" y="38" width="9" height="8" fill="#f4efe4" opacity=".85"/><path d="M22 10l3 3M42 10l-3 3M32 3v4" stroke="#c9a14a" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/>',pop:'<g transform="rotate(-14 23 50)"><path d="M18 14H28Q29 28 23 34Q17 28 18 14Z" fill="#c9a14a" opacity=".85" transform="translate(1 1)"/><path d="M17.0 12.0Q17.0 30.0 23.0 36.0Q14.9 30.5 16.3 12.2Z" fill="#f4efe4"/><path d="M29.0 12.0Q29.0 30.0 23.0 36.0Q31.1 30.5 29.7 12.2Z" fill="#f4efe4"/><path d="M23.0 36.0Q23.0 43.0 23.0 50.0Q21.4 43.0 22.4 36.0Z" fill="#f4efe4"/><path d="M18.0 51.0Q23.0 51.0 28.0 51.0Q23.0 52.8 18.0 51.6Z" fill="#f4efe4"/></g><g transform="rotate(14 41 50)"><path d="M36 14H46Q47 28 41 34Q35 28 36 14Z" fill="#c9a14a" opacity=".85" transform="translate(1 1)"/><path d="M35.0 12.0Q35.0 30.0 41.0 36.0Q32.9 30.5 34.3 12.2Z" fill="#f4efe4"/><path d="M47.0 12.0Q47.0 30.0 41.0 36.0Q49.1 30.5 47.7 12.2Z" fill="#f4efe4"/><path d="M41.0 36.0Q41.0 43.0 41.0 50.0Q39.4 43.0 40.4 36.0Z" fill="#f4efe4"/><path d="M36.0 51.0Q41.0 51.0 46.0 51.0Q41.0 52.8 36.0 51.6Z" fill="#f4efe4"/></g><path d="M32 5v5M26 7l2 4M38 7l-2 4" stroke="#f4efe4" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/><circle cx="28" cy="20" r="1" fill="#f4efe4"/><circle cx="36" cy="22" r="1.2" fill="#f4efe4"/>',wish:'<path d="M32.0 13.0L37.3 25.7L51.0 26.8L40.6 35.8L43.8 49.2L32.0 42.0L20.2 49.2L23.4 35.8L13.0 26.8L26.7 25.7Z" fill="#c9a14a" opacity="0.9" transform="translate(1.5 1.2)"/><path d="M32.0 13.0Q33.5 19.8 37.3 25.7Q31.3 20.7 31.2 13.3Z" fill="#f4efe4"/><path d="M37.3 25.7Q44.1 27.5 51.0 26.8Q43.9 29.9 37.2 26.6Z" fill="#f4efe4"/><path d="M51.0 26.8Q45.0 30.4 40.6 35.8Q43.4 28.6 50.5 26.2Z" fill="#f4efe4"/><path d="M40.6 35.8Q41.0 42.8 43.8 49.2Q38.7 43.3 39.7 36.0Z" fill="#f4efe4"/><path d="M43.8 49.2Q38.5 44.6 32.0 42.0Q39.8 42.5 44.2 48.5Z" fill="#f4efe4"/><path d="M32.0 42.0Q25.5 44.6 20.2 49.2Q24.2 42.5 31.6 41.3Z" fill="#f4efe4"/><path d="M20.2 49.2Q23.0 42.8 23.4 35.8Q25.3 43.3 21.1 49.4Z" fill="#f4efe4"/><path d="M23.4 35.8Q19.0 30.4 13.0 26.8Q20.6 28.6 24.0 35.1Z" fill="#f4efe4"/><path d="M13.0 26.8Q19.9 27.5 26.7 25.7Q20.1 29.9 13.0 27.7Z" fill="#f4efe4"/><path d="M26.7 25.7Q30.5 19.8 32.0 13.0Q32.7 20.7 27.5 26.0Z" fill="#f4efe4"/><path d="M10 12l1 2M54 50l1 2" stroke="#f4efe4" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="1"/><circle cx="52" cy="12" r="1.4" fill="#f4efe4"/>',trek:'<g transform="translate(32 33) scale(.86) translate(-32 -33)"><path d="M34.8 8.8L34.1 8.7L32.7 8.8L31.7 9.4L31.0 10.1L30.6 10.9L29.6 14.3L29.5 15.3L28.9 16.8L28.8 17.8L28.2 19.3L26.6 25.7L26.1 26.2L25.0 26.3L24.6 26.2L24.2 25.7L24.2 25.2L23.8 23.9L23.8 23.4L23.2 21.5L23.2 21.0L22.8 19.7L22.8 19.2L22.2 17.4L22.2 16.8L21.4 13.4L21.0 12.6L20.1 11.8L19.3 11.4L17.3 11.5L16.4 12.1L15.9 12.6L15.4 13.9L15.7 17.2L15.2 17.6L14.8 17.8L14.0 17.8L13.8 17.6L12.3 17.8L11.7 18.1L11.1 18.8L10.5 19.9L10.5 21.4L10.6 21.5L10.6 22.4L10.8 22.5L10.8 23.4L10.9 23.5L10.9 24.3L11.3 26.4L11.3 27.4L11.5 27.6L11.5 28.4L11.6 28.5L11.6 29.4L11.7 29.5L11.7 30.3L11.9 30.5L11.9 31.3L12.3 33.4L12.3 34.5L12.4 34.7L12.4 44.7L12.9 47.0L13.4 48.6L14.4 50.6L15.7 52.4L17.1 53.8L18.7 55.1L21.1 56.3L22.4 56.7L24.6 57.2L28.4 57.2L28.5 57.0L30.2 56.9L33.5 55.9L37.3 53.9L39.4 52.4L43.3 48.5L53.1 38.2L53.4 37.6L53.4 36.9L53.1 36.4L50.7 35.0L49.5 34.7L47.4 34.7L46.1 35.0L44.6 35.8L40.9 38.6L40.0 38.7L39.5 38.6L39.1 38.2L39.1 36.8L39.5 35.2L39.5 34.5L40.7 29.2L40.7 28.5L41.8 23.2L41.8 22.5L42.1 21.7L42.1 21.0L42.5 19.5L43.0 15.8L42.3 14.1L41.2 13.2L40.4 12.9L39.3 12.9L39.1 13.0L37.7 12.9L37.3 12.5L37.2 11.2L36.5 10.0L35.9 9.4Z" fill="#c4425c" opacity=".95" transform="translate(1 .8)"/><path d="M52.5 37.1L51.7 36.4L50.0 35.7L49.6 35.7L49.5 35.5L47.4 35.5L47.2 35.7L46.4 35.8L45.3 36.4L39.0 41.1L30.9 41.1L30.7 41.2L29.9 41.2L29.8 41.4L28.9 41.5L28.1 41.9L27.0 42.8L27.0 43.1L27.7 43.1L27.8 43.2L29.2 43.2L29.3 43.3L30.9 43.3L31.0 43.5L35.4 43.5L35.5 43.3L37.0 43.2L37.2 43.1L38.1 42.9L38.3 42.8L39.8 42.4L41.1 41.7L41.4 41.7L41.6 41.4L43.0 40.7L44.7 39.4L46.7 38.6L47.1 38.6L47.2 38.4L49.7 38.4L50.9 38.9L51.3 38.9L52.5 37.6ZM11.3 19.9L11.3 21.5L11.5 21.8L11.9 21.8L12.7 21.3L13.0 21.3L13.1 21.1L13.8 21.1L14.0 21.0L15.4 21.3L15.4 20.3L15.2 20.2L15.2 19.7L14.4 18.8L13.6 18.6L13.4 18.5L12.4 18.6L11.6 19.3ZM37.6 15.1L37.6 15.7L38.0 15.7L38.1 15.5L39.8 15.5L40.0 15.7L40.4 15.7L41.8 16.5L42.2 16.5L42.2 15.8L42.1 15.7L41.9 15.0L41.4 14.3L40.7 13.9L40.2 13.9L40.1 13.7L39.4 13.7L39.3 13.9L39.0 13.9L38.4 14.1ZM16.2 13.7L16.2 15.3L16.4 15.4L16.4 16.1L16.5 16.2L17.1 16.1L17.5 15.7L18.0 15.4L19.0 15.3L19.2 15.1L19.7 15.1L19.8 15.3L21.0 15.4L21.0 15.0L20.8 14.8L20.8 14.4L20.7 14.3L20.7 13.9L20.4 13.2L19.8 12.6L19.3 12.3L19.0 12.3L18.9 12.2L17.9 12.2L17.8 12.3L17.5 12.3L16.5 13.2ZM31.4 10.9L31.2 12.1L31.4 12.1L32.0 11.8L33.8 11.8L34.9 12.2L36.1 13.2L36.3 13.2L36.5 12.9L36.5 11.6L36.2 11.2L36.2 10.9L35.8 10.4L34.7 9.7L33.0 9.7L32.1 10.1Z" fill="#e2788c"/><path d="M34.8 8.8L34.1 8.7L32.7 8.8L31.7 9.4L31.0 10.1L30.6 10.9L29.6 14.3L29.5 15.3L28.9 16.8L28.8 17.8L28.2 19.3L26.6 25.7L26.1 26.2L25.0 26.3L24.6 26.2L24.2 25.7L24.2 25.2L23.8 23.9L23.8 23.4L23.2 21.5L23.2 21.0L22.8 19.7L22.8 19.2L22.2 17.4L22.2 16.8L21.4 13.4L21.0 12.6L20.1 11.8L19.3 11.4L17.3 11.5L16.4 12.1L15.9 12.6L15.4 13.9L15.7 17.2L15.2 17.6L14.8 17.8L14.0 17.8L13.8 17.6L12.3 17.8L11.7 18.1L11.1 18.8L10.5 19.9L10.5 21.4L10.6 21.5L10.6 22.4L10.8 22.5L10.8 23.4L10.9 23.5L10.9 24.3L11.3 26.4L11.3 27.4L11.5 27.6L11.5 28.4L11.6 28.5L11.6 29.4L11.7 29.5L11.7 30.3L11.9 30.5L11.9 31.3L12.3 33.4L12.3 34.5L12.4 34.7L12.4 44.7L12.9 47.0L13.4 48.6L14.4 50.6L15.7 52.4L17.1 53.8L18.7 55.1L21.1 56.3L22.4 56.7L24.6 57.2L28.4 57.2L28.5 57.0L30.2 56.9L33.5 55.9L37.3 53.9L39.4 52.4L43.3 48.5L53.1 38.2L53.4 37.6L53.4 36.9L53.1 36.4L50.7 35.0L49.5 34.7L47.4 34.7L46.1 35.0L44.6 35.8L40.9 38.6L40.0 38.7L39.5 38.6L39.1 38.2L39.1 36.8L39.5 35.2L39.5 34.5L40.7 29.2L40.7 28.5L41.8 23.2L41.8 22.5L42.1 21.7L42.1 21.0L42.5 19.5L43.0 15.8L42.3 14.1L41.2 13.2L40.4 12.9L39.3 12.9L39.1 13.0L37.7 12.9L37.3 12.5L37.2 11.2L36.5 10.0L35.9 9.4Z" fill="none" stroke="#f4efe4" stroke-width="2.2" stroke-linejoin="round"/><path d="M40.5 39.7L38.3 39.7L38.1 39.6L38.1 39.0L38.1 39.4L37.9 39.7L30.0 39.7L29.9 39.8L29.2 39.8L27.3 40.7L26.1 41.5L25.4 42.2L24.7 43.2L24.6 43.9L24.9 44.3L25.4 44.3L27.1 42.4L28.1 41.7L29.5 41.1L29.9 41.1L30.0 41.0L38.8 41.0ZM14.7 18.8L15.2 19.3L15.5 19.9L15.5 20.4L15.7 20.6L15.7 21.1L15.8 21.3L15.8 22.1L15.9 22.2L15.9 22.9L16.1 23.1L16.1 23.8L16.2 23.9L16.2 24.6L16.4 24.8L16.4 25.5L16.5 25.6L16.5 26.3L16.6 26.4L16.6 27.1L16.8 27.3L16.8 28.0L16.9 28.1L16.9 28.8L17.1 28.9L17.1 29.6L17.2 29.8L17.2 30.5L17.3 30.6L17.5 32.0L17.8 32.3L18.3 32.3L18.6 32.2L18.7 31.5L18.6 31.3L18.6 30.6L18.5 30.5L18.5 29.8L18.3 29.6L18.3 28.9L18.2 28.8L18.2 28.1L18.0 28.0L18.0 27.3L17.9 27.1L17.9 26.3L17.8 26.2L17.8 25.5L17.6 25.3L17.6 24.6L17.5 24.5L17.5 23.8L17.3 23.6L17.3 22.9L17.2 22.8L17.2 22.1L17.1 22.0L17.1 21.3L16.9 21.1L16.9 20.3L16.8 20.2L16.6 18.6L16.5 18.8ZM38.3 14.0L36.5 14.0L36.3 13.9L36.2 14.8L35.9 15.3L36.1 15.4L35.9 15.5L35.9 16.0L35.6 16.5L35.5 17.5L35.2 18.1L34.9 19.6L34.7 20.2L34.4 21.7L34.1 22.2L33.8 23.8L33.5 24.3L33.4 25.3L33.1 25.9L32.8 27.4L32.6 28.0L32.6 28.4L32.4 28.5L32.4 28.9L32.1 29.6L32.1 30.5L32.6 30.8L32.8 30.8L33.3 30.5L33.4 29.6L33.8 28.5L33.8 28.1L34.1 27.6L34.4 26.0L34.7 25.5L34.9 23.9L35.2 23.4L35.5 21.8L35.6 21.7L35.9 20.3L36.2 19.7L36.5 18.2L36.7 17.6L37.0 16.1L37.3 15.7L37.3 15.3L37.6 14.7Z" fill="#7a141c" stroke="#7a141c" stroke-width=".4" stroke-linejoin="round"/></g><path d="M9 9l1.2 2.6 2.6 1.2-2.6 1.2L9 16.6l-1.2-2.6-2.6-1.2 2.6-1.2z" fill="#c9a14a"/><circle cx="57" cy="13" r="1.2" fill="#f4efe4"/><circle cx="7" cy="40" r="1" fill="#f4efe4"/>',secret:'<text x="32" y="45" text-anchor="middle" font-family="Georgia,serif" font-style="italic" font-weight="700" font-size="36" fill="#f4efe4">?</text><circle cx="48" cy="16" r="1.6" fill="#c9a14a"/><circle cx="15" cy="46" r="1.2" fill="#c9a14a"/>'};
var ACH_TAG={rated:'Swirl, sip, judge. Repeat.',snaps:'No label is safe.',notes:'Tasting notes, now with opinions.',countries:'Passport stamps, but make them corks.',regions:'Same grape, new zip code.',areas:'You can taste the dirt. Respectfully.',grapes:'Collect them all. Drink them all.',span:'Decades in a decanter.',old:'Older than some of your friends.',napa:'Cab country, card-carrying member.',paso:'Sunshine, limestone and big reds.',pinot:'Chasing the heartbreak grape.',zin:'Big, jammy, unapologetic. Like you.',mosel:'The one white that gets a pass.',bench:'The bar, set high.',perfect:'No notes.',tough:'Raised eyebrow. Lowered score.',gem:'You liked it before it was cool.',open:'Fine. The white was good.',streak:'Consistency is a virtue.',night:'Tomorrow’s problem.',weeks:'Wednesday is wine night now.',stock:'A cellar, not a shelf.',pop:'The cellar was for drinking all along.',wish:'Someday, bottle. Someday.',trek:'Logic dictates: open it.'};
var ACH_UID=0;
function achSvg(art,c,lk,k){return '<defs><linearGradient id="wsh" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".3"/></linearGradient><filter id="wwb"><feTurbulence type="fractalNoise" baseFrequency=".06" numOctaves="2" seed="3"/><feDisplacementMap in="SourceGraphic" scale="1.6"/></filter><clipPath id="'+k+'"><circle cx="32" cy="32" r="27"/></clipPath></defs>'+
 (lk?'<circle cx="32" cy="32" r="30" fill="none" stroke="#4a3c2e" stroke-width="1.5" stroke-dasharray="3 3"/><circle cx="32" cy="32" r="27" fill="#1f1813"/>':'<circle cx="32" cy="32" r="31" fill="'+c+'"/><circle cx="32" cy="32" r="31" fill="url(#wsh)"/><circle cx="32" cy="32" r="27" fill="#241c14"/>')+
 '<g clip-path="url(#'+k+')"'+(lk?' style="filter:grayscale(1);opacity:.35"':'')+'><g transform="translate(32 33) scale(.78) translate(-32 -32)"><g filter="url(#wwb)">'+art+'</g></g></g>'}
var ACH_LEVELS=[[0,'Curious Sipper','🍇'],[0.12,'Enthusiast','🍷'],[0.28,'Connoisseur','🥂'],[0.45,'Cellar Master','🗝️'],[0.62,'Sommelier','🎖️'],[0.8,'Master Sommelier','👑']];
function achDefs(){if(typeof CACHE==='undefined'||!CACHE||!CACHE.length)return null;
  var C=CACHE,R=C.filter(function(e){return e.your_rating!=null}),yr=new Date().getFullYear();
  var g=function(e){return tKey(e,'grape')},gIs=function(e,re){return re.test(g(e)||'')},txt=function(e){return [e.region,e.regional_wine_style,e.wine_name].join(' ')};
  var V=C.map(function(e){return Number(e.vintage)}).filter(function(v){return v>1900&&v<=yr});
  var oldest=R.map(function(e){return Number(e.vintage)}).filter(function(v){return v>1900&&v<=yr});
  var mr=lsGet('myrate',[]),sl=lsGet('scanlog',[]),cl=lsGet('cellog',[]);
  var days=achDays(C.map(function(e){return e.scan_date}).concat(mr.map(function(x){return x.at}),sl.map(function(x){return x.t})));
  var cr=function(e){return e.community_rating!=null&&e.community_rating!==''?Number(e.community_rating):null};
  var isTrek=function(r){var e=r.e||r;return isDisplayOnly(r)||/star ?trek|ch[a\u00e2]teau picard/i.test((e.winery||'')+' '+(e.wine_name||''))};
  var trek=C.some(isTrek)||(typeof CELLAR!=='undefined'&&CELLAR.some(isTrek));
  return [
   {id:'rated',cat:'Milestones',ic:'🍷',nm:'Taster',d:'Rate {n} wine{s}',v:R.length,t:[10,50,100,250,500,750,1000]},
   {id:'snaps',cat:'Milestones',ic:'📸',nm:'Label Hunter',d:'Snap or look up {n} wine{s} in Winer',v:sl.length,t:[5,25,50,100,250]},
   {id:'notes',cat:'Milestones',ic:'✍️',nm:'Wordsmith',d:'Write your own notes on {n} wine{s}',v:achCount(C,function(e){return e.your_notes&&String(e.your_notes).trim()}),t:[5,10,25,50,100]},
   {id:'countries',cat:'Exploring',ic:'🌍',nm:'Globetrotter',d:'Try wines from {n} countries',v:achUniq(C,function(e){return e.country}),t:[3,5,10,20,30]},
   {id:'regions',cat:'Exploring',ic:'🗺️',nm:'Region Hopper',d:'Try wines from {n} regions',v:achUniq(C,function(e){return tKey(e,'region')}),t:[10,25,50,75,100]},
   {id:'areas',cat:'Exploring',ic:'📍',nm:'Terroirist',d:'Try wines from {n} areas',v:achUniq(C,function(e){return tKey(e,'area')}),t:[25,50,100,200,300]},
   {id:'grapes',cat:'Exploring',ic:'🍇',nm:'Grape Nerd',d:'Try {n} different grapes',v:achUniq(C,function(e){var k=g(e);return /^other/i.test(k||'')?null:k}),t:[10,20,30,40,50,60]},
   {id:'span',cat:'Exploring',ic:'🕰️',nm:'Time Traveler',d:'Cover {n} years between your oldest and newest vintage',v:V.length?Math.max.apply(null,V)-Math.min.apply(null,V):0,t:[10,20,30,40,50]},
   {id:'old',cat:'Exploring',ic:'🏛️',nm:'Old Soul',d:'Rate a wine {n} years old or more',v:oldest.length?yr-Math.min.apply(null,oldest):0,t:[10,20,30,40,50]},
   {id:'napa',cat:'Your style',ic:'🏔️',nm:'Napa Native',d:'Try {n} Napa Valley wines',v:achCount(C,function(e){return /napa/i.test(txt(e))}),t:[10,25,50,100,150,200]},
   {id:'paso',cat:'Your style',ic:'🌄',nm:'Paso Regular',d:'Try {n} Paso Robles wines',v:achCount(C,function(e){return /paso robles/i.test(txt(e))}),t:[5,10,25,50]},
   {id:'pinot',cat:'Your style',ic:'🍒',nm:'Pinot Pilgrim',d:'Try {n} Pinot Noirs',v:achCount(C,function(e){return gIs(e,/pinot noir/i)}),t:[10,25,50,100,150]},
   {id:'zin',cat:'Your style',ic:'🔥',nm:'Zin Zealot',d:'Try {n} Zinfandels',v:achCount(C,function(e){return gIs(e,/zinfandel|primitivo/i)}),t:[10,25,50,75,100]},
   {id:'mosel',cat:'Your style',ic:'🍏',nm:'Riesling Ritual',d:'Try {n} Rieslings',v:achCount(C,function(e){return gIs(e,/riesling/i)}),t:[5,10,25,50,75]},
   {id:'bench',cat:'Your style',ic:'👑',nm:'Benchmark',d:'Rate {n} wine{s} 4.5 or higher',v:achCount(R,function(e){return e.your_rating>=4.5}),t:[1,5,10,25,50]},
   {id:'perfect',cat:'Your style',ic:'💯',nm:'Perfection',d:'Give {n} wine{s} a perfect 5.0',v:achCount(R,function(e){return e.your_rating>=5}),t:[1,3,5]},
   {id:'tough',cat:'The critic',ic:'🧐',nm:'Tough Crowd',d:'Rate {n} wine{s} at least 0.5 below the crowd',v:achCount(R,function(e){var c=cr(e);return c!=null&&c-e.your_rating>=0.5}),t:[10,50,100,250,500]},
   {id:'gem',cat:'The critic',ic:'💎',nm:'Hidden Gem',d:'Rate {n} wine{s} at least 0.5 above the crowd',v:achCount(R,function(e){var c=cr(e);return c!=null&&e.your_rating-c>=0.5}),t:[1,5,10,25,50]},
   {id:'open',cat:'The critic',ic:'🙃',nm:'Open Mind',d:'Rate {n} white{s}, rosé{s} or sparkler{s} 4.0+ (not Riesling)',v:achCount(R,function(e){return /white|ros|sparkl/i.test(e.wine_type||'')&&!gIs(e,/riesling/i)&&e.your_rating>=4}),t:[1,3,5,10]},
   {id:'streak',cat:'Habits',ic:'⚡',nm:'On a Roll',d:'Log wines {n} days in a row',v:achStreak(days),t:[2,3,5,7,14]},
   {id:'night',cat:'Habits',ic:'🎉',nm:'Big Night',d:'Log {n} wine{s} in one day',v:achMaxDay(days),t:[3,5,8,12]},
   {id:'weeks',cat:'Habits',ic:'📅',nm:'Regular',d:'Log wines in {n} different weeks',v:achWeeks(days),t:[4,12,26,52,104]},
   {id:'stock',cat:'Cellar',ic:'🍾',nm:'Stocked',d:'Keep {n} bottle{s} in your cellar',v:typeof cellarCountAll==='function'?cellarCountAll():0,t:[6,12,24,48,96]},
   {id:'pop',cat:'Cellar',ic:'🥂',nm:'Pop the Cork',d:'Open {n} bottle{s} from your cellar',v:achCount(cl,function(x){return x.act==='drink'}),t:[1,5,10,25,50,100]},
   {id:'wish',cat:'Cellar',ic:'⭐',nm:'Dreamer',d:'Save {n} wine{s} to your wishlist',v:wl().length,t:[1,5,10,25]}
  ].concat([{id:'trek',cat:'Secret',ic:'🖖',nm:'Live Long and Prosper',d:'Own a bottle from the final frontier',v:trek?1:0,t:[1],secret:true}])}
function showAch(){sideOpen();document.getElementById('out').innerHTML='<button class="back" onclick="sideBack()">← Back</button>'+achHtml();scrollTo(0,0)}
document.addEventListener('DOMContentLoaded',function(){['cellarLink','wishCount','applyMyRates','logScan','cxSave'].forEach(function(n){var f=window[n];if(typeof f!=='function')return;window[n]=function(){var r=f.apply(this,arguments);achSoon();return r}});
  var st=document.getElementById('st');if(st)new MutationObserver(achSoon).observe(st,{childList:true,characterData:true,subtree:true});achSoon()});
function achOpen(){showAch()}
</script></div>
<div id="dock" class="dock"><label class="btn"><span class="bmain">SNAP IT</span><small class="bsub">(a label, bottle, or wine list)</small><input id="z" type="file" accept="image/*" capture="environment"></label><div class="tq"><input id="tq" placeholder="Or type a wine, e.g. 2019 Ridge Lytton Springs" enterkeyhint="search" onkeydown="if(event.key===&quot;Enter&quot;)typedGo()"><button onclick="typedGo()">Ingest</button></div></div><input id="f" type="file" style="display:none"><input id="m" type="file" style="display:none">
<div class="navl navb stb"><span id="st" class="wlink" onclick="showList()">Loading your wine list…</span></div><div class="navl navb"><a class="wlink" onclick="showTaste()">◔ Your taste</a><a id="clink" class="wlink" onclick="showCellar()">▤ Your cellar</a><a id="wlink" class="wlink" onclick="showWish()">★ Wishlist</a></div><div class="navl navb"><span id="achb" class="wlink achb" onclick="showAch()"><span>🏆 Achievements</span></span></div><div class="quip" onclick="newQuip()"><div class="qb"><div id="quipt">Swirl first. Opinions later.</div><div class="qa">— Winer</div></div><div class="qh">Tap for another</div></div>
<div id="out"></div>
<script>` + MATCH_JS + "\n" + SCORE_JS + String.raw`
setTimeout(function(){wishCount()},0);var CACHE=null,IDX=null,S=null,CELLAR=[],MENU=null;
(function(){try{var l=document.createElement('link');l.rel='manifest';l.href='/manifest.webmanifest';document.head.appendChild(l);var a=document.createElement('link');a.rel='apple-touch-icon';a.href='/icon-192.png';document.head.appendChild(a);var m=document.createElement('meta');m.name='theme-color';m.content='#1a1410';document.head.appendChild(m);if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js')}catch(e){}})();
fetch('/cellar').then(function(r){return r.json()}).then(function(c){CELLAR0=c||[];applyCellar()}).catch(function(){});
var CELLAR0=[];
function cellKey(e){return norm(e.winery)+'|'+norm(e.wine_name)+'|'+(e.vintage||'')}
function cxGet(){return lsGet('cellx',{})}
function locSum(L){var n=0;Object.keys(L||{}).forEach(function(k){n+=L[k]});return n}
function applyCellar(){var X=cxGet(),rp={};Object.keys(X).forEach(function(k){(X[k].rep||[]).forEach(function(r){rp[r]=1})});
  CELLAR=CELLAR0.filter(function(e){return !rp[cellKey(e)]}).concat(Object.keys(X).map(function(k){var o=X[k],n=locSum(o.locs);return n>0?Object.assign({},o.entry,{cellar_count:n,locs:o.locs,_ck:k}):null}).filter(Boolean));cellarLink()}
function locName(l){return l||'Cellar'}
function locClean(v){v=String(v||'').trim();return /^cellar$/i.test(v)?'':v}
function allLocs(){var X=cxGet(),m={'':1};Object.keys(X).forEach(function(k){Object.keys(X[k].locs||{}).forEach(function(l){m[l]=1})});return Object.keys(m)}
var CLOCS=[],CMOVE=-1,CADD=1;
function celForm(id){var c=cxFor(id),L=c.o.locs;CLOCS=Object.keys(L).filter(function(l){return L[l]>0});
  var h='';CLOCS.forEach(function(l,i){h+='<div class="clr"><span class="clrn"><b>'+esc(locName(l))+'</b> ×'+L[l]+'</span><button class="mini" onclick="celDrink('+i+')">🍷 Drank one</button></div>';
    if(CMOVE===i)h+='<div class="clm">Move <select id="cmq">'+Array.apply(null,{length:L[l]}).map(function(_,j){return '<option>'+(j+1)+'</option>'}).join('')+'</select> to'+locPick('cmto',l)+'<button class="fxgo" onclick="celMove('+i+')">Move</button></div>'});
  if(!CLOCS.length)h+='<div class="su" style="margin-bottom:8px">Not in your cellar yet.</div>';
  if(c.o.srcs&&c.o.srcs.length)h+='<div class="pn" style="margin-top:8px">Received from: '+c.o.srcs.map(esc).join(', ')+'</div>';
  h+='<div class="clm"><b>Add bottles</b><div class="cstep"><button class="mini" onclick="celStep(-1)">−</button><span id="cadn">'+CADD+'</span><button class="mini" onclick="celStep(1)">+</button></div>Received from'+srcPick()+'<button class="fxgo" onclick="celAdd()">Add to cellar</button></div>';
  return h+'<div class="pn" style="margin-top:8px">Saved to your Winer cellar.</div>'}
function locPick(idn,cur){var L=allLocs();return '<input id="'+idn+'" class="cloc" placeholder="Location, e.g. Wine fridge" value="'+esc(cur===''?'':cur||'')+'"><div class="chips" style="margin:6px 0 8px">'+L.map(function(l){return '<button class="chip" onclick="document.getElementById(&quot;'+idn+'&quot;).value=this.dataset.l" data-l="'+esc(l)+'">'+esc(locName(l))+'</button>'}).join('')+'</div>'}
function toggleCel(){var f=document.getElementById('celf');if(f)f.style.display=f.style.display==='none'?'block':'none'}
function celRe(open){render();var f=document.getElementById('celf');if(f&&open){f.style.display='block'}}
function celStep(d){CADD=Math.max(1,Math.min(24,CADD+d));var e=document.getElementById('cadn');if(e)e.textContent=CADD}
function srcPick(){var X=cxGet(),m={};Object.keys(X).forEach(function(k){(X[k].srcs||[]).forEach(function(v){m[v]=1})});var L=Object.keys(m);return '<input id="csrc" class="cloc" placeholder="e.g. Costco, gift from Dana, winery visit">'+(L.length?'<div class="chips" style="margin:6px 0 8px">'+L.map(function(v){return '<button class="chip" onclick="document.getElementById(&quot;csrc&quot;).value=this.dataset.v" data-v="'+esc(v)+'">'+esc(v)+'</button>'}).join('')+'</div>':'<div style="height:8px"></div>')}
function celAdd(){var id=identity(),c=cxFor(id),to='',src=(document.getElementById('csrc').value||'').trim();c.o.locs[to]=(c.o.locs[to]||0)+CADD;if(src){c.o.srcs=c.o.srcs||[];if(c.o.srcs.indexOf(src)<0)c.o.srcs.push(src)}cxSave(c,'add',CADD,null,to,src);CADD=1;CMOVE=-1;celRe(true)}
function celDrink(i){var id=identity(),c=cxFor(id),l=CLOCS[i];if(!c.o.locs[l])return;c.o.locs[l]-=1;if(!c.o.locs[l])delete c.o.locs[l];cxSave(c,'drink',1,l,null);CMOVE=-1;render();var f=document.getElementById('ratef');if(f){f.style.display='block';f.scrollIntoView({behavior:'smooth',block:'center'})}}
function celMoveOpen(i){CMOVE=CMOVE===i?-1:i;celRe(true)}
function celMove(i){var id=identity(),c=cxFor(id),l=CLOCS[i],q=Number(document.getElementById('cmq').value)||1,to=locClean(document.getElementById('cmto').value);if(to===l){CMOVE=-1;celRe(true);return}
  q=Math.min(q,c.o.locs[l]||0);if(!q)return;c.o.locs[l]-=q;if(!c.o.locs[l])delete c.o.locs[l];c.o.locs[to]=(c.o.locs[to]||0)+q;cxSave(c,'move',q,l,to);CMOVE=-1;celRe(true)}
function cellarCount(id){var k=norm(id.winery)+'|'+norm(id.wine_name),n=0;CELLAR.forEach(function(e){if(norm(e.winery)+'|'+norm(e.wine_name)===k&&(!id.vintage||!e.vintage||Number(e.vintage)===Number(id.vintage)))n+=Number(e.cellar_count||1)});return n}
async function shrink(file,max,q){var img=await new Promise(function(r){var i=new Image();i.onload=function(){r(i)};i.src=URL.createObjectURL(file)});
  var s=Math.min(1,max/Math.max(img.width,img.height)),c=document.createElement('canvas');c.width=img.width*s;c.height=img.height*s;c.getContext('2d').drawImage(img,0,0,c.width,c.height);return c.toDataURL('image/jpeg',q)}
function callMenu(data,m){return fetch('/menu',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({image:data,model:m})}).then(function(r){return r.json()}).catch(function(e){return {model:m,error:String(e)}})}
document.getElementById('m').onchange=async function(e){var file=e.target.files[0];if(!file)return;e.target.value='';var out=document.getElementById('out'),adding=MENU&&MENU.adding;
  var data=await shrink(file,1600,0.85);out.innerHTML='<img class="thumb" src="'+data+'"><div class="card"><div class="muted">Reading the wine list\u2026 (longer lists take ~10s)</div></div>';
  var t0=performance.now(),x=await callMenu(data,'gemma');if(x.error||!x.items||!x.items.length)x=await callMenu(data,'scout');
  if(x.error||!x.items||!x.items.length){out.innerHTML='<img class="thumb" src="'+data+'"><div class="card">Couldn\'t read that list. Try a flatter, closer shot of one page.<div class="muted">'+esc(x.error||x.raw||'no wines found')+'</div></div>';if(adding)MENU.adding=false;return}
  while(!IDX)await new Promise(function(r){setTimeout(r,100)});
  var items=x.items.map(function(r){return menuItem(r,data)});logScans(x.items);
  if(adding){MENU.items=MENU.items.concat(items);MENU.pages++;MENU.adding=false}else MENU={items:items,pages:1};
  MENU.ms=Math.round(performance.now()-t0);MENU.model=x.model;renderMenu()};
function snapHedge(data){return new Promise(function(res){var done=false,started=1,finished=0,last=null,t;
  function ok(x){return x&&!x.error&&x.items&&x.items.length}
  function fin(x){finished++;if(done)return;if(ok(x)){done=true;clearTimeout(t);res(x);return}last=x;if(started===1){clearTimeout(t);go()}else if(finished>=started)res(last)}
  function go(){if(started>1)return;started=2;callSnap(data,'scout').then(fin)}
  callSnap(data,'gemma').then(fin);t=setTimeout(go,6000)})}
function callSnap(data,m){var ac=new AbortController(),tm=setTimeout(function(){ac.abort()},20000);return fetch('/snap',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({image:data,model:m}),signal:ac.signal}).finally(function(){clearTimeout(tm)}).then(function(r){return r.json()}).catch(function(e){return {model:m,error:String(e)}})}
document.getElementById('z').onchange=async function(e){PREV=null;TP=null;var file=e.target.files[0];if(!file)return;e.target.value='';var out=document.getElementById('out'),adding=MENU&&MENU.adding;
  var data=await shrink(file,1280,0.85);out.innerHTML='<img class="thumb" src="'+data+'"><div class="card"><div class="muted">Reading\u2026</div></div>';
  var t0=performance.now(),x=await snapHedge(data);
  if(x.error||!x.items||!x.items.length){out.innerHTML='<img class="thumb" src="'+data+'"><div class="card">Couldn\'t read that. Try a straight-on, closer shot.<div class="muted">'+esc(x.error||x.raw||'nothing found')+'</div></div>';if(adding)MENU.adding=false;return}
  while(!IDX)await new Promise(function(r){setTimeout(r,100)});
  var ms=Math.round(performance.now()-t0);
  if(!adding&&x.kind==='label'&&x.items.length===1){var r=x.items[0],read={winery:r.producer||'',wine_name:r.wine||'',vintage:r.vintage||null,region:r.region||'',grape:r.grape||'',other_text:r.other_text||''};
    var m2=matchLabel(read,IDX),v=verdict(m2);
    S={data:data,read:read,matches:m2,verdict:v,pick:(!m2.length||v==='new'||m2[0].score<0.7||(read.wine_name&&m2[0].name_score<0.45))?-1:0,vintage:read.vintage?Number(read.vintage):null,ms:ms,model:x.model,note:'',snapItems:x.items};render();logScan();return}
  S=null;var items=x.items.map(function(r){return menuItem(r,data)});logScans(x.items);
  if(adding){MENU.items=MENU.items.concat(items);MENU.pages++;MENU.adding=false}else MENU={items:items,pages:1,kind:x.kind};
  MENU.ms=ms;MENU.model=x.model;renderMenu()};
async function typedGo(){var el=document.getElementById('tq'),q=(el.value||'').trim();if(!q)return;el.blur();PREV=null;TP=null;MENU=null;
  var out=document.getElementById('out');out.innerHTML='<div class="card"><div class="muted">Looking up “'+esc(q)+'”…</div></div>';
  var ym=q.match(/\b(19[5-9]\d|20[0-4]\d)\b/),y=ym?Number(ym[1]):null,t=q.replace(/\b(19[5-9]\d|20[0-4]\d)\b/,' ').replace(/\s+/g,' ').trim();
  var it=null;try{var ac=new AbortController(),tm=setTimeout(function(){ac.abort()},12000);var j=await fetch('/parse',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:q}),signal:ac.signal}).then(function(r){return r.json()});clearTimeout(tm);it=j&&j.item}catch(e){}
  while(!IDX)await new Promise(function(r){setTimeout(r,100)});
  var vy=it&&Number(it.vintage)>1900?Number(it.vintage):y;
  var read=it&&(it.producer||it.wine)?{winery:String(it.producer||''),wine_name:String(it.wine||''),vintage:vy,region:String(it.region||''),grape:String(it.grape||''),other_text:t}:{winery:'',wine_name:t,vintage:y,region:'',grape:'',other_text:t};
  var m2=matchLabel(read,IDX),v=verdict(m2);
  S={data:null,read:read,matches:m2,verdict:v,pick:(!m2.length||v==='new'||m2[0].score<0.7||(read.wine_name&&m2[0].name_score<0.45))?-1:0,vintage:vy,ms:0,model:'typed',note:'',typed:q};render();logScan();el.value=''}
function logScan(){try{var id=identity(),L=lsGet('scanlog',[]);L.push({t:Date.now(),winery:id.winery,wine_name:id.wine_name,vintage:id.vintage||null,typed:S&&S.typed||null});if(L.length>500)L=L.slice(-500);lsSet('scanlog',L)}catch(e){}}
function fmtD(t){return new Date(t).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}
function menuItem(r,data){var read={winery:r.producer||'',wine_name:r.wine||'',vintage:r.vintage?Number(r.vintage):null,region:r.region||'',grape:r.grape||''};
  var ms=matchLabel(read,IDX),v=verdict(ms);
  var st={data:data,read:read,matches:ms,verdict:v,pick:(!ms.length||v==='new'||ms[0].score<0.7||(read.wine_name&&ms[0].name_score<0.45))?-1:0,vintage:read.vintage,ms:0,model:'',note:'',fromMenu:true,price:r.price_bottle||r.price_glass||null};
  var id=identityOf(st),p=predict(id,CACHE);
  return {st:st,id:id,p:p,glass:r.price_glass!=null?Number(r.price_glass):null,bottle:r.price_bottle!=null?Number(r.price_bottle):null,section:r.section||''}}
function miniRing(s){var off=(163*(1-Math.max(0,Math.min(1,s/5)))).toFixed(1);return '<div class="mr"><svg width="64" height="64" viewBox="0 0 64 64"><circle cx="32" cy="32" r="26" fill="none" stroke="#3a2f22" stroke-width="6"/><circle cx="32" cy="32" r="26" fill="none" stroke="'+scoreColor(s)+'" stroke-width="6" stroke-linecap="round" stroke-dasharray="163" stroke-dashoffset="'+off+'"/></svg><div class="v">'+s.toFixed(1)+'</div></div>'}
// ---- Edit details (region, country, style...; saved to every row of this bottle) ----
var EDIT_FIELDS=[['region','Region'],['country','Country'],['regional_wine_style','Style']];

function fldKeys(id){var b=norm(id.winery)+'|'+norm(id.wine_name),k=wlKey(id),L=[];(CACHE||[]).forEach(function(z){if(z._local)return;var zk=z.wkey||wlKey(z);if(norm(z.winery)+'|'+norm(z.wine_name)===b&&L.indexOf(zk)<0)L.push(zk)});L.sort(function(a,c){return (c===k)-(a===k)});return L}
function fldRow(id){var k=fldKeys(id)[0];return k&&rowFor(k)||{}}
function fldForm(id){var e=fldRow(id);return '<div class="fxh">Fix a detail. It updates every entry of this one in your list.</div>'+EDIT_FIELDS.map(function(f){return '<label>'+f[1]+'<input id="fd_'+f[0]+'" value="'+esc(e[f[0]]==null?'':String(e[f[0]]))+'"'+(f[2]==='num'?' inputmode="decimal"':'')+'></label>'}).join('')+'<button class="fxgo" onclick="saveFld()">Save details</button>'}
function toggleFld(){var el=document.getElementById('fldf');if(el)el.style.display=el.style.display==='none'?'block':'none'}
function saveFld(){var id=identity(),K=fldKeys(id),k=K[0],e=fldRow(id),jobs=[];EDIT_FIELDS.forEach(function(f){var el=document.getElementById('fd_'+f[0]);if(!el)return;var v=el.value.trim(),cur=e[f[0]]==null?'':String(e[f[0]]);if(v===cur)return;
    if(f[2]==='num'){var m=v.match(/[\d.]+/);v=m?Number(m[0]):'';if(/proof/i.test(el.value)&&v)v=Math.round(v*5)/10}
    (CACHE||[]).forEach(function(z){if(K.indexOf(z.wkey||wlKey(z))>=0){z[f[0]]=v===''?null:v;z._fl=undefined;z._rp=undefined}});
    jobs.push(api('field',{k:k,rep:K.slice(1),field:f[0],value:v}))});
  if(!jobs.length){toggleFld();return}
  Promise.all(jobs).then(function(r){var bad=r.filter(function(x){return !x||!x.ok}).length;if(bad)alert('Some details couldn\u2019t be saved. Try again.');S.p2=null;render()})}
// ---- Dish fit: rank a scanned list for what you're eating ----
function dishGo(){var el=document.getElementById('dishq'),d=(el&&el.value||'').trim();if(!d||!MENU)return;MENU.dish=d;MENU.dishBusy=true;renderMenu();
  var items=MENU.items.map(function(x){return {label:[x.id.winery,x.id.wine_name,x.id.vintage].filter(Boolean).join(' '),style:x.id.style||x.p.variety||x.st.read.grape||''}});
  fetch('/api/dish',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({dish:d,items:items})}).then(function(r){return r.json()}).then(function(j){var F=j&&j.fits||[];
    MENU.items.forEach(function(x,i){x.fit=F[i]&&F[i].fit?F[i]:null});MENU.dishBusy=false;renderMenu()}).catch(function(){MENU.dishBusy=false;MENU.dishErr=true;renderMenu()})}
function dishClear(){if(!MENU)return;MENU.dish=null;MENU.items.forEach(function(x){x.fit=null});renderMenu()}

function renderMenu(){var rk=function(x){return x.fit&&MENU.dish?0.6*x.p.score+0.4*x.fit.fit:x.p.score},it=MENU.items.slice().sort(function(a,b){return rk(b)-rk(a)});MENU.sorted=it;
  var priced=it.filter(function(x){return x.bottle}).map(function(x){return x.bottle}).sort(function(a,b){return a-b}),med=priced.length?priced[Math.floor((priced.length-1)/2)]:null,best=null;
  if(med!=null)it.forEach(function(x){if(x.bottle&&x.bottle<=med&&x.p.score>=3.5&&(!best||x.p.score>best.p.score))best=x});
  var h='<div class="muted" style="margin-top:12px">'+it.length+' wines \u00b7 '+MENU.pages+' photo'+(MENU.pages>1?'s':'')+' \u00b7 '+MENU.model+' '+MENU.ms+' ms \u00b7 ranked by your predicted score'+(MENU.dish&&!MENU.dishBusy?' and fit with '+esc(MENU.dish):'')+'</div>';
  h+='<div class="tq dishq"><input id="dishq" placeholder="What are you eating? e.g. ribeye" value="'+esc(MENU.dish||'')+'" onkeydown="if(event.key===\'Enter\')dishGo()"><button onclick="dishGo()">'+(MENU.dishBusy?'\u2026':'Match')+'</button>'+(MENU.dish?'<button onclick="dishClear()">\u2715</button>':'')+'</div>'+(MENU.dishErr?'<div class="muted">Couldn\u2019t check the dish. Try again.</div>':'');
  h+='<div class="grid">'+it.map(function(x,i){var b='';if(x.p.tier===1)b+='<span class="br">Rated '+x.p.score.toFixed(1)+'</span>';var cc=cellarCount(x.id);if(cc)b+='<span class="bc">In cellar ('+cc+')</span>';if(x===best)b+='<span class="bv1">Best value</span>';if(x.st.verdict==='pick'&&x.st.pick>=0)b+='<span>Check match</span>';if(x.fit&&MENU.dish)b+='<span class="bf" title="'+esc(x.fit.why)+'" style="color:'+occColor(x.fit.fit)+'">Dish fit '+x.fit.fit+'/5</span>';
    var price=x.bottle?'$'+x.bottle:(x.glass?'$'+x.glass+' gl':'');
    return '<div class="mc" onclick="openItem('+i+')"><span class="rk">#'+(i+1)+'</span><span class="pr">'+price+'</span>'+miniRing(x.p.score)+'<div class="mcf" style="color:'+(x.p.tier===1?'#d9c7a7':CONF_COLOR[x.p.confidence])+'">'+(x.p.tier===1?'previous':x.p.confidence)+'</div><div class="mn">'+esc(x.id.wine_name)+'</div><div class="mm">'+esc([x.id.winery,x.id.vintage].filter(Boolean).join(' \u00b7 '))+'</div>'+(b?'<div class="bd">'+b+'</div>':'')+(x.fit&&MENU.dish&&x.fit.why?'<div class="fw">'+esc(x.fit.why)+'</div>':'')+'</div>'}).join('')+'</div>';
  h+='<div style="margin-top:14px"><label class="btn b2" onclick="MENU.adding=true">+ Add another photo<input type="file" accept="image/*" capture="environment" onchange="document.getElementById(\'z\').onchange(event)"></label></div>';
  document.getElementById('out').innerHTML=h;window.scrollTo(0,0)}
function openItem(i){var x=MENU.sorted[i];S=x.st;S.p2=null;render();window.scrollTo(0,0)}
function backToMenu(){S=null;renderMenu()}
// ---- Scanned: every wine read off a wine list, menu or shelf photo lands in your wine list (2026-12-10) ----
function scDay(){var d=new Date();return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2)}
function scVin(r){var v=Number(r&&r.vintage);return v>0?v:''}
function scKey(r){return norm(r.producer||'')+'|'+norm(r.wine||'')+'|'+scVin(r)}
function scans(){return lsGet('scans',[])}
function scToast(t){var e=document.createElement('div');e.textContent=t;e.style.cssText='position:fixed;left:50%;bottom:28px;transform:translateX(-50%);background:#e8dcc8;color:#1a1410;padding:10px 16px;border-radius:12px;font-weight:600;font-size:14px;z-index:95;max-width:90%;text-align:center;box-shadow:0 8px 24px rgba(0,0,0,.5)';document.body.appendChild(e);setTimeout(function(){e.remove()},2600)}
function scOnList(r){if(!IDX||!r)return false;var ms=matchLabel({winery:r.producer||'',wine_name:r.wine||'',vintage:scVin(r)||null,region:r.region||'',grape:r.grape||''},IDX);return verdict(ms)==='confident'}
function scRows(){return scans().filter(function(s){return !scOnList(s.item)})}
function logScans(raw){var day=scDay(),L=scans(),seen={},out=[],nw=0;
  (raw||[]).forEach(function(r){if(!r||!(r.producer||r.wine))return;var k=scKey(r);if(seen[k])return;seen[k]=1;out.push(r);
    var s=L.filter(function(x){return x.k===k})[0];
    if(s){if(s.last_seen!==day){s.times=(s.times||1)+1;s.last_seen=day}s.item=r;if(r.price_glass!=null)s.price_glass=r.price_glass;if(r.price_bottle!=null)s.price_bottle=r.price_bottle}
    else{L.unshift({k:k,item:r,price_glass:r.price_glass==null?null:r.price_glass,price_bottle:r.price_bottle==null?null:r.price_bottle,first_seen:day,last_seen:day,times:1});if(!scOnList(r))nw++}});
  if(!out.length)return;lsSet('scans',L);var q=lsGet('scanq',[]);q.push({items:out,day:day});lsSet('scanq',q);flushScans();if(nw)scToast('Added '+nw+' to your wine list under Scanned')}
var SCBUSY=false;
function flushScans(){var q=lsGet('scanq',[]);if(!q.length||SCBUSY)return Promise.resolve();SCBUSY=true;
  return q.reduce(function(pr,b){return pr.then(function(){return fetch('/api/scans',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(j){if(!j||!j.ok)throw 0;var c=lsGet('scanq',[]);c.shift();lsSet('scanq',c)})})},Promise.resolve()).catch(function(){}).then(function(){SCBUSY=false})}
function pullScans(){flushScans().then(function(){return fetch('/api/scans',{cache:'no-store'}).then(function(r){return r.json()})}).then(function(j){if(j&&j.list&&!lsGet('scanq',[]).length){lsSet('scans',j.list);if(WL&&document.getElementById('wltab'))renderList()}}).catch(function(){})}
var SCV=[];
function scShort(d){var t=new Date(String(d)+'T12:00:00');return isNaN(t)?'':t.toLocaleDateString('en-US',{month:'short',day:'numeric'})}
function wlTab(f){WL.f=f;WL.y=0;renderList();scrollTo(0,0)}
function wlTabs(){var el=document.getElementById('wltab');if(!el)return;el.innerHTML=[['','All wines'],['scan','Scanned ('+scRows().length+')']].map(function(o){var on=(WL.f||'')===o[0];return '<button onclick="wlTab(\''+o[0]+'\')" style="background:'+(on?'#2f261a':'#241c14')+';border:1px solid '+(on?'#d98e2b':'#3a2d20')+';color:'+(on?'#f0c987':'#e8dcc8')+';border-radius:999px;padding:6px 12px;font-size:13px;cursor:pointer">'+o[1]+'</button>'}).join('')}
function renderScans(){var qs=norm(WL.q||'').split(' ').filter(Boolean),all=scRows();
  var L=all.map(function(s){var r=s.item||{},m=menuItem(r,'');return {s:s,r:r,m:m,t:norm([r.producer,r.wine,r.region,r.grape,r.vintage].join(' '))}}).filter(function(x){return qs.every(function(q){return x.t.indexOf(q)>=0})});
  var nmOf=function(id){return norm(id.wine_name).indexOf(norm(id.winery))===0?id.wine_name:id.winery+' '+id.wine_name};
  var sk=WL.s==='a'?'y':['r','n','y'].indexOf(WL.s)<0?'r':WL.s;
  L=srtBy(L,sk==='n'?function(x){return norm(nmOf(x.m.id))}:sk==='y'?function(x){return String(x.s.last_seen||'')}:function(x){return x.m.p.score},(sk==='n')!==!!WL.d);SCV=L;
  var so=document.getElementById('wlso');if(so)so.innerHTML='<span class="muted">'+L.length+' scanned, not on your list yet · Sort:</span> '+sortLinks([['r','Predicted'],['n','A–Z','Z–A'],['y','Recently seen']],sk,!!WL.d);
  var h='';L.forEach(function(x,i){var s=x.s,id=x.m.id,t=s.times||1,pr=s.price_bottle?'$'+s.price_bottle:s.price_glass?'$'+s.price_glass+' glass':'';
    h+='<div style="display:flex;align-items:flex-start;gap:2px"><button class="cli" style="flex:1" onclick="openScanWine('+i+')"><span class="clt"><b>'+esc(nmOf(id))+'</b><span class="muted" style="display:block">'+esc([id.region,id.vintage].filter(Boolean).join(' · '))+'</span><span class="muted" style="display:block">'+esc(['Seen '+scShort(s.last_seen)+(t>1?' · '+t+' times':''),pr].filter(Boolean).join(' · '))+'</span></span><span class="wls" style="color:'+scoreColor(x.m.p.score)+'">'+x.m.p.score.toFixed(1)+'</span></button><button onclick="scanRm('+i+')" aria-label="Remove" style="background:none;border:0;color:#6b5f4f;font-size:17px;padding:14px 2px 14px 6px;cursor:pointer">✕</button></div>'});
  var el=document.getElementById('wlr');if(el)el.innerHTML=h||'<div class="su">'+(all.length?'No scanned wines match.':'Nothing yet. Snap a wine list, menu or shelf and every wine on it lands here, so you can find it again.')+'</div>'}
function openScanWine(i){var x=SCV[i];if(!x)return;if(WL)WL.y=scrollY;var m=menuItem(x.r,'');S=m.st;S.fromMenu=false;S.fromList=true;S.p2=null;render();scrollTo(0,0)}
function scanRm(i){var x=SCV[i];if(!x)return;lsSet('scans',scans().filter(function(s){return s.k!==x.s.k}));var q=lsGet('scanq',[]);q.push({action:'remove',k:x.s.k});lsSet('scanq',q);flushScans();renderList()}
fetch('/cache').then(function(r){return r.json()}).then(function(c){CACHE=c;applyMyRates();document.getElementById('st').textContent=IDX.list.length+' wines loaded';syncAll();syncWish();pullCrit();pullPhotos();pullScans()});
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function safeUrl(u){u=String(u==null?'':u).trim();return /^https?:\/\//i.test(u)?u:'#'}
function race(data){return new Promise(function(res){var done=false,fails=[],n=1,slow=false;
  function fin(x){if(done)return;if(x&&!x.error&&x.read){done=true;x.note=(slow&&x.model==='scout'&&!fails.length?'gemma slow (>3s)':fails.join(' | '));res(x);return}
    fails.push(x.model+' failed: '+String(x.error||('no JSON: '+(x.raw||''))).slice(0,120));if(n===1)go();else if(fails.length===2){done=true;res({error:fails.join(' | ')})}}
  function go(){if(n===2)return;n=2;call(data,'scout').then(function(x){x.model='scout';fin(x)})}
  call(data,'gemma').then(function(x){x.model='gemma';fin(x)});
  setTimeout(function(){if(!done&&n===1){slow=true;go()}},3000)})}
function call(data,m){return fetch('/read',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({image:data,model:m})}).then(function(r){return r.json()}).catch(function(e){return {model:m,error:String(e)}})}
document.getElementById('f').onchange=async function(e){var file=e.target.files[0];if(!file)return;var out=document.getElementById('out');
  var img=await new Promise(function(r){var i=new Image();i.onload=function(){r(i)};i.src=URL.createObjectURL(file)});
  var s=Math.min(1,1024/Math.max(img.width,img.height)),c=document.createElement('canvas');c.width=img.width*s;c.height=img.height*s;c.getContext('2d').drawImage(img,0,0,c.width,c.height);
  var data=c.toDataURL('image/jpeg',0.85);out.innerHTML='<img class="thumb" src="'+data+'"><div class="card"><div class="muted">Reading label…</div></div>';
  var t0=performance.now(),x=await race(data);
  if(x.error||!x.read){out.innerHTML='<img class="thumb" src="'+data+'"><div class="card">Couldn\'t read that label. Try a straight-on, closer shot.<div class="muted">'+esc(x.error||x.raw)+'</div></div>';return}
  while(!IDX)await new Promise(function(r){setTimeout(r,100)});
  var ms=matchLabel(x.read,IDX),v=verdict(ms);
  S={data:data,read:x.read,matches:ms,verdict:v,pick:(v==='new'||ms[0].score<0.7||(x.read.wine_name&&ms[0].name_score<0.45))?-1:0,vintage:x.read.vintage?Number(x.read.vintage):null,ms:Math.round(performance.now()-t0),model:x.model,note:x.note||''};
  render();};
function identity(){return identityOf(S)}
function identityOf(S){var r=S.read;if(S.pick<0)return {winery:r.winery||'Unknown producer',wine_name:r.wine_name||r.grape||'Unknown wine',vintage:S.vintage,region:r.region||'',style:'',grapeHint:r.grape,country:''};
  var m=S.matches[S.pick],e=CACHE.find(function(z){return norm(z.winery)+'|'+norm(z.wine_name)===m.key});
  return {winery:e.winery,wine_name:e.wine_name,vintage:S.vintage,region:e.region||r.region||'',style:e.regional_wine_style||'',grapeHint:r.grape,country:e.country||'',onFile:m.vintages_on_file}}
function render(){var id=identity(),p=predict(id,CACHE),col=scoreColor(p.score),off=(377*(1-Math.max(0,Math.min(1,p.score/5)))).toFixed(1);
  var h=(S.fromMenu?'<button class="back" onclick="backToMenu()">\u2190 Back to the list</button>':S.fromList?'<button class="back" onclick="backList()">← Back to your wine list</button>':S.fromCellar?'<button class="back" onclick="backCellar()">\u2190 Back to your cellar</button>':'')+(S.data?'<img class="thumb" src="'+S.data+'">':listImg(id)?'<img class="thumb lim'+(LIMO?' limo':'')+'" src="'+listImg(id)+'" onerror="this.remove()">':'');
  h+='<div class="card"><div class="ring-wrap"><svg width="140" height="140" viewBox="0 0 140 140"><circle class="ring-bg" cx="70" cy="70" r="60"/><circle class="ring-fg" cx="70" cy="70" r="60" stroke="'+col+'" stroke-dasharray="377" stroke-dashoffset="'+off+'"/></svg><div class="ring-label"><div class="score">'+p.score.toFixed(1)+'</div></div></div>';
  var cc=cellarCount(id);if(cc)h+='<div class="cel">In your cellar ('+cc+')</div>';
  h+=(p.tier===1?'<div class="confidence" style="color:#d9c7a7">Previous score</div>':'<div class="confidence" style="color:'+CONF_COLOR[p.confidence]+'">'+p.confidence+' confidence</div>')+'<div class="wine-name">'+esc(id.wine_name)+'</div>';
  h+='<div class="wine-meta">'+esc([id.winery,id.vintage||'Vintage ?',id.region].filter(Boolean).join(' · '))+'</div>';
  if(p.parts){h+='<button class="link" onclick="this.nextSibling.classList.toggle(\'open\')">Why this score?</button><div class="why">'+p.parts.map(function(q){return '<div><span>'+esc(q.label)+' <span class="muted">· '+esc(q.src)+'</span></span><span>'+q.value.toFixed(2)+' × '+q.weight+'</span></div>'}).join('')+(p.trend?'<div><span>Vintage trend</span><span>'+(p.trend>0?'+':'')+p.trend+'</span></div>':'')+(p.vadj?'<div><span>Vintage <span class="muted">· '+esc(p.vadj.note)+'</span></span><span>'+(p.vadj.adj>0?'+':'')+p.vadj.adj+'</span></div>':'')+'</div>'}
  h+='<button class="link" onclick="tg(this)">Other predicted scores</button><div class="why ops" id="opsb">'+opsHtml(id,p)+'</div>';
  var vs=[];(id.onFile||[]).forEach(function(z){var y=Number(z.vintage);if(y&&vs.indexOf(y)<0)vs.push(y)});vs.sort(function(a,b){return b-a});
  var opts=vs.filter(function(y){return y!==S.vintage});
  var _yr='';if(!S.vintage||opts.length){_yr+='<div class="chips"><span class="muted" style="width:100%">'+(S.vintage?'Other years of this wine on your list:':'No vintage on the label. Which one?')+'</span>';
    opts.forEach(function(y){_yr+='<button class="chip" onclick="setV('+y+')">'+y+'</button>'});_yr+='</div>'}
  var _hf='<div class="hr"></div><button class="fix" onclick="toggleFix()">\u270e Wrong wine or year?</button><div class="fixf" id="fixf" style="display:none">'+fixForm()+'</div>'+(fldKeys(id).length?'<button class="fix" onclick="toggleFld()">\u270e Edit details</button><div class="fixf" id="fldf" style="display:none">'+fldForm(id)+'</div>':'');
  h+='<div class="acts"><button class="act" onclick="toggleCel()">▤ Cellar</button><button class="act" onclick="toggleRate()">'+(myRate(id)?'✓ Rated '+myRate(id).rating.toFixed(1)+(myRate(id).at?' · '+new Date(myRate(id).at).toLocaleDateString('en-US',{month:'short',day:'numeric'}):''):'✓ Rate it')+'</button><button class="act" id="wbtn" onclick="toggleWish()">'+(inWish(id)?'★ Wishlist':'☆ Wishlist')+'</button><button class="act" onclick="shareCard()">↗ Share card</button><button class="act" onclick="goDeep()">🔎 Go deeper</button></div>'+deepBox(id)+'<div class="fixf ratef" id="ratef" style="display:none">'+rateForm(id,p)+'</div><div class="fixf celf" id="celf" style="display:none">'+celForm(id)+'</div>'+_yr+_hf;
  h+='</div>';
  if(!S.userPicked&&(S.verdict!=='confident'||S.pick!==0)){h+='<div class="muted">'+(S.verdict==='new'?'Not in your list? Or tap a match:':'Not sure which wine. Tap the right one:')+'</div><div class="alt">';
    S.matches.forEach(function(m,i){h+='<button class="'+(i===S.pick?'on':'')+'" onclick="setP('+i+')"><span>'+esc(m.winery)+' — '+esc(m.wine_name)+'</span><span class="s">'+m.score+'</span></button>'});
    h+='<button class="'+(S.pick<0?'on':'')+'" onclick="setP(-1)"><span>None of these (new wine)</span><span></span></button></div>'}
  h+='<div class="card fc" id="full">'+fullCard(id,p)+'</div>';
  h+='<div class="dbg"><b>Testing info</b> (for testing only, won'+"'"+'t be in the final app)<br>'+(S.fromMenu?'from wine list':S.model+' \u00b7 '+S.ms+' ms')+(S.note?' · '+esc(S.note):'')+' · read: '+esc([S.raw0?S.raw0.winery:S.read.winery,S.raw0?S.raw0.wine_name:S.read.wine_name,S.raw0?S.raw0.vintage:S.read.vintage].filter(Boolean).join(' · '))+(S.raw0?' (you corrected it)':'')+'</div>';
  document.getElementById('out').innerHTML=h;pass2(id,p)}
// ---- Other predicted scores (Vivino fit and typical misses from leave-one-out on 768 of your rated wines, 2026-11-28) ----
var VIVA=1.16,VIVB=0.541;
function tg(b){b.nextSibling.classList.toggle('open')}
function lsGet(k,d){try{return JSON.parse(localStorage.getItem(k)||'null')||d}catch(e){return d}}
function lsSet(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}
function logCrit(key,avg){var L=lsGet('critlog',{});L[key]=avg;lsSet('critlog',L)}
function critCal(){var L=lsGet('critlog',{}),pts=[];
  Object.keys(L).forEach(function(k){var q=k.split('|'),e=CACHE.find(function(z){return norm(z.winery)===q[0]&&norm(z.wine_name)===q[1]&&String(z.vintage)===q[2]&&z.your_rating!=null});if(e)pts.push([L[k],e.your_rating])});
  if(pts.length<10)return {n:pts.length};
  var n=pts.length,mx=0,my=0,sxy=0,sxx=0;pts.forEach(function(q){mx+=q[0];my+=q[1]});mx/=n;my/=n;
  pts.forEach(function(q){sxy+=(q[0]-mx)*(q[1]-my);sxx+=(q[0]-mx)*(q[0]-mx)});var b=sxx?sxy/sxx:0;return {n:n,a:my-b*mx,b:b}}
function clamp5(x){return Math.min(5,Math.max(1,x))}
function otherScores(id,p,P){var tier1=p.tier===1,form=p.score;
  if(tier1){var k=norm(id.winery)+'|'+norm(id.wine_name),vy=Number(id.vintage);form=predict(id,CACHE.filter(function(z){return !(norm(z.winery)+'|'+norm(z.wine_name)===k&&Number(z.vintage)===vy)})).score}
  var vv=P.viv&&P.viv.found?P.viv.avg:(P.savedComm||null),va=vv?clamp5(VIVA+VIVB*vv):null,bl=va!=null?(form+va)/2:null;
  var cal=critCal(),ca=null;if(P.crit&&P.crit.avg&&cal.b!=null)ca=clamp5(cal.a+cal.b*P.crit.avg);
  return {tier1:tier1,actual:tier1?p.score:null,form:form,va:va,bl:bl,ca:ca,cal:cal,gr:grapeRegion(id,p),vivPending:!P.vivDone&&!vv,critPending:!!(P.crit&&P.crit.loading)}}
function opsHtml(id,p){var P=S.p2||{},o=otherScores(id,p,P);
  var R=[];function row(name,v,note,miss){var off=o.tier1&&v!=null?(note?' · ':'')+'off by '+Math.abs(v-o.actual).toFixed(1):'';
    R.push({m:miss?+miss:9,h:'<div class="opr"><span><b>'+name+'</b><span class="opn">'+note+off+'</span></span><span class="opv"'+(v!=null?' style="color:'+scoreColor(v)+'"':'')+'>'+(v!=null?v.toFixed(1)+(miss?'<small>± '+miss+'</small>':''):(note.indexOf('Waiting')===0?'…':'—'))+'</span></div>'});return ''}
  var h='<div class="opi">Other formula methods\' predictions:</div>';
  h+=row('Current',o.form,'Main score','0.50');
  h+=row('Vivino adjusted',o.va,o.va!=null?'Vivino converted to how you rate':o.vivPending?'Waiting for Vivino':'No Vivino score','0.51');
  h+=row('Blend',o.bl,o.bl!=null?'Current + Vivino adjusted':o.vivPending?'Waiting for Vivino':'Needs a Vivino score','0.48');
  h+=row('Grape + region',o.gr?o.gr.v:null,o.gr?'Your '+esc(o.gr.label)+' average ('+o.gr.n+' wines)':'Grape not recognized','0.52');
  h+=row('Critics adjusted',o.ca,o.ca!=null?'Critic average converted to how you rate':o.cal.n<10?'Learning how critics compare to you: '+o.cal.n+' of 10 wines so far':o.critPending?'Waiting for critic scores':'No critic scores');
  R.sort(function(a,b){return a.m-b.m});h+=R.map(function(r){return r.h}).join('');
  return h}
function logPred(id,p){if(p.tier===1||!id.vintage)return;var P=S.p2||{},o=otherScores(id,p,P),L=lsGet('predlog',{}),k=norm(id.winery)+'|'+norm(id.wine_name)+'|'+id.vintage;
  L[k]={t:Date.now(),gr:o.gr?+o.gr.v.toFixed(2):null,form:+o.form.toFixed(2),va:o.va!=null?+o.va.toFixed(2):null,bl:o.bl!=null?+o.bl.toFixed(2):null,ca:o.ca!=null?+o.ca.toFixed(2):null};lsSet('predlog',L)}
// ---- Wishlist (kept on this phone) ----
function wl(){return lsGet('wish',[])}
function wlKey(id){return norm(id.winery)+'|'+norm(id.wine_name)+'|'+(id.vintage||'')}
function inWish(id){var k=wlKey(id);return wl().some(function(w){return w.k===k})}
function wishCount(){var b=document.getElementById('wlink');if(b)b.textContent='★ Wishlist ('+wl().length+')'}
function showWish(){sideOpen();var L=wl(),h='<button class="back" onclick="sideBack()">← Back</button><div class="card"><div class="st">Wishlist</div>';
  if(!L.length)h+='<div class="su">Nothing saved yet. Tap “Save to wishlist” on any wine.</div>';
  L.forEach(function(w,i){h+='<div class="wli"><span class="wlt"><b>'+esc(w.wine_name)+'</b><span class="muted">'+esc([w.winery,w.vintage,w.price?'$'+w.price+' on the list':null,new Date(w.at).toLocaleDateString()].filter(Boolean).join(' · '))+'</span></span><span class="wls" style="color:'+scoreColor(w.score)+'">'+w.score.toFixed(1)+'</span><button class="wlx" onclick="rmWish('+i+')" aria-label="Remove">✕</button></div>'});
  document.getElementById('out').innerHTML=h+'</div>';scrollTo(0,0)}
// ---- Share card (image) ----
function wrapText(g,t,x,y,maxW,lh,maxLines){var words=String(t||'').split(' '),line='',n=0;
  for(var i=0;i<words.length;i++){var test=line?line+' '+words[i]:words[i];if(g.measureText(test).width>maxW&&line){n++;if(n===maxLines){g.fillText(line+'…',x,y);return y+lh}g.fillText(line,x,y);y+=lh;line=words[i]}else line=test}
  if(line){g.fillText(line,x,y);y+=lh}return y}
async function shareCard(){var id=identity(),p=predict(id,CACHE),P=S.p2||{},W=1080,H=1350,cv=document.createElement('canvas');cv.width=W;cv.height=H;var g=cv.getContext('2d'),F='system-ui,-apple-system,Segoe UI,Roboto,sans-serif';
  g.fillStyle='#1a1410';g.fillRect(0,0,W,H);
  var img=new Image(),src=S.data||listImg(id),gray=!S.data&&LIMO;if(src)await new Promise(function(r){img.onload=r;img.onerror=r;img.src=src});var ph=470;
  if(img.width){var sc=Math.max(W/img.width,ph/img.height),iw=img.width*sc,ih=img.height*sc;g.save();g.beginPath();g.rect(0,0,W,ph);g.clip();if(gray)g.filter='grayscale(1) brightness(.8)';g.drawImage(img,(W-iw)/2,(ph-ih)/2,iw,ih);g.restore();
    var gr=g.createLinearGradient(0,ph-220,0,ph);gr.addColorStop(0,'rgba(26,20,16,0)');gr.addColorStop(1,'#1a1410');g.fillStyle=gr;g.fillRect(0,ph-220,W,220)}
  var cx=W/2,cy=575,col=scoreColor(p.score);g.lineWidth=22;g.lineCap='round';g.strokeStyle='#3a2f22';g.beginPath();g.arc(cx,cy,112,0,Math.PI*2);g.stroke();
  g.strokeStyle=col;g.beginPath();g.arc(cx,cy,112,-Math.PI/2,-Math.PI/2+Math.PI*2*Math.max(0.01,Math.min(1,p.score/5)));g.stroke();
  g.textAlign='center';g.fillStyle='#fff';g.font='bold 92px '+F;g.fillText(p.score.toFixed(1),cx,cy+32);
  g.font='600 28px '+F;g.fillStyle=p.tier===1?'#d9c7a7':CONF_COLOR[p.confidence];g.fillText(p.tier===1?'MY RATING':'MY PREDICTED SCORE',cx,cy+160);
  g.fillStyle='#f5f0e8';g.font='bold 54px '+F;var y=wrapText(g,id.wine_name,cx,cy+240,960,62,2);
  g.fillStyle='#b5a892';g.font='32px '+F;y=wrapText(g,[id.winery,id.vintage,id.region].filter(Boolean).join(' · '),cx,y+6,960,40,2);
  var V=P.viv,comm=V&&V.found?Math.round(V.avg*20):P.savedComm?Math.round(P.savedComm*20):null,ex=P.crit&&P.crit.avg?P.crit.avg:null,dw=drinkWindow(id,p);
  var stats=[['COMMUNITY',comm!=null?String(comm):'—'],['CRITICS',ex!=null?String(ex):'—'],['DRINK',dw?dw.text:'—']];y+=40;
  stats.forEach(function(s,i){var x=W*(i+0.5)/3;g.fillStyle='#9b8f7f';g.font='600 24px '+F;g.fillText(s[0],x,y);g.fillStyle='#f5f0e8';g.font='bold 46px '+F;g.fillText(s[1],x,y+56)});
  y+=120;if(P.rules&&P.rules.pairings&&P.rules.pairings.length){g.fillStyle='#9b8f7f';g.font='600 24px '+F;g.fillText('PAIRS WITH',cx,y);g.fillStyle='#e8dcc8';g.font='32px '+F;y=wrapText(g,P.rules.pairings.slice(0,3).join(' · '),cx,y+48,960,40,2)}
  var Hh=Math.min(H,y+90);g.fillStyle='#6b5f4f';g.font='24px '+F;g.fillText('Winer',cx,Hh-34);var c2=document.createElement('canvas');c2.width=W;c2.height=Hh;c2.getContext('2d').drawImage(cv,0,0);cv=c2;
  var blob=await new Promise(function(r){cv.toBlob(r,'image/png')}),name=('winer-'+id.winery+'-'+id.wine_name+(id.vintage?'-'+id.vintage:'')).replace(/[^a-z0-9]+/gi,'-').toLowerCase()+'.png',file=new File([blob],name,{type:'image/png'});
  SHR={blob:blob,file:file,name:name,title:id.wine_name};var u=URL.createObjectURL(blob),ov=document.createElement('div');ov.id='shov';
  ov.innerHTML='<div class="shb"><img src="'+u+'"><div class="acts">'+(navigator.canShare&&navigator.canShare({files:[file]})?'<button class="act" onclick="shareGo()">↗ Share</button>':'')+'<button class="act" onclick="shareSave()">⤓ Save image</button><button class="act" onclick="shareClose()">✕ Close</button></div></div>';
  ov.onclick=function(e){if(e.target===ov)shareClose()};document.body.appendChild(ov)}
var SHR=null;
async function shareGo(){if(!SHR)return;try{await navigator.share({files:[SHR.file],title:SHR.title})}catch(e){if(e&&e.name!=='AbortError')shareSave()}}
function shareSave(){if(!SHR)return;var a=document.createElement('a');a.href=URL.createObjectURL(SHR.blob);a.download=SHR.name;document.body.appendChild(a);a.click();a.remove()}
function shareClose(){var o=document.getElementById('shov');if(o)o.remove()}
// ---- Grape + region average (typical miss 0.52 across 768 rated wines) ----
function capW(s){return String(s||'').split(' ').map(function(w){return w?w.charAt(0).toUpperCase()+w.slice(1):w}).join(' ')}
function grapeOfId(id,p){return gOf([id.wine_name,id.style,id.grapeHint].join(' '))||(p.variety&&GRAPES.indexOf(p.variety)>=0?p.variety:null)}
function grapeRegion(id,p){var g=grapeOfId(id,p);if(!g)return null;var key=norm(id.winery)+'|'+norm(id.wine_name),reg=norm(String(id.region||'').split(',').pop());
  var same=CACHE.filter(function(e){return e.your_rating!=null&&norm(e.winery)+'|'+norm(e.wine_name)!==key&&gOf(e.wine_name+' '+(e.regional_wine_style||''))===g});
  var both=reg?same.filter(function(e){return norm(String(e.region||'').split(',').pop())===reg}):[],L=both.length>=3?both:same;if(!L.length)return null;
  return {v:L.reduce(function(s,e){return s+e.your_rating},0)/L.length,n:L.length,label:(both.length>=3?String(id.region).split(',').pop().trim()+' ':'')+capW(g)}}
var TSTY=[[/bordeaux|medoc|pauillac|margaux|emilion|pomerol|pessac|julien|estephe|graves|meritage/,'Bordeaux Blend','White Bordeaux'],[/barolo|barbaresco|nebbiolo/,'Nebbiolo'],[/brunello|chianti|tuscan|montalcino|sangiovese/,'Sangiovese'],[/rioja|ribera|toro|tempranillo/,'Tempranillo','White Rioja'],[/rhone|chateauneuf|gsm|gigondas/,'Rhône Blend'],[/beaujolais/,'Gamay'],[/champagne|sparkling|cava|prosecco|cremant/,'Sparkling','Sparkling'],[/monastrell/,'Monastrell'],[/mencia/,'Mencía'],[/saperavi/,'Saperavi'],[/verdejo/,'Verdejo','Verdejo'],[/muscadet/,'Muscadet','Muscadet'],[/ice wine/,'Dessert','Dessert'],[/rose/,'Rosé','Rosé'],[/red blend/,'Red Blend']];
function tGrape(e){var g=gOf(e.wine_name+' '+(e.regional_wine_style||''));if(g)return capW(g);var t=norm((e.regional_wine_style||'')+' '+e.wine_name),wt=e.wine_type||'',white=/White/.test(wt);
  if(/Sparkling/.test(wt))return 'Sparkling';if(/Ros/.test(wt))return 'Rosé';if(/Dessert|Fortified/.test(wt))return 'Dessert & fortified';
  for(var i=0;i<TSTY.length;i++)if(TSTY[i][0].test(t)){var v=white?TSTY[i][2]:TSTY[i][1];if(v)return v}
  return white?'Other white':/Red/.test(wt)?'Other red':'Other'}
function tAvg(L){var r=L.filter(function(x){return x.your_rating!=null});return r.length?r.reduce(function(s,x){return s+x.your_rating},0)/r.length:null}
function pieSvg(G,total){var a=-Math.PI/2,h='<svg viewBox="0 0 220 220" class="pie" role="img" aria-label="Pie chart">';
  if(G.length===1)return h+'<circle cx="110" cy="110" r="100" fill="'+TPAL[0]+'" onclick="tPick(0)"><title>'+esc(G[0].k)+': '+G[0].n+'</title></circle></svg>';
  G.forEach(function(x,i){var f=x.n/total,b=a+f*Math.PI*2,large=f>0.5?1:0,x1=110+100*Math.cos(a),y1=110+100*Math.sin(a),x2=110+100*Math.cos(b),y2=110+100*Math.sin(b);
    h+='<path d="M110,110 L'+x1.toFixed(2)+','+y1.toFixed(2)+' A100,100 0 '+large+' 1 '+x2.toFixed(2)+','+y2.toFixed(2)+' Z" fill="'+(x.other?TOTHER:TPAL[i])+'" stroke="#241c14" stroke-width="2" onclick="tPick('+i+')"><title>'+esc(x.k)+': '+x.n+' wines ('+Math.round(f*100)+'%)</title></path>';a=b});
  return h+'</svg>'}
var RMAP={"california":["California",0],"north coast":["California"],"lodi":["California"],"livermore valley":["California"],"capay valley":["California"],"contra costa county":["California"],"san francisco bay":["California"],"wine of united states":["United States (general)",0],"oakville":["California","Napa Valley"],"rutherford":["California","Napa Valley"],"stags leap district":["California","Napa Valley"],"calistoga":["California","Napa Valley"],"yountville":["California","Napa Valley"],"st helena":["California","Napa Valley"],"howell mountain":["California","Napa Valley"],"mount veeder":["California","Napa Valley"],"napa county":["California","Napa Valley"],"napa valley":["California"],"sonoma county":["California"],"central coast":["California"],"mendocino":["California"],"lake county":["California"],"sierra foothills":["California"],"los carneros":["California"],"alexander valley":["California","Sonoma County"],"russian river valley":["California","Sonoma County"],"dry creek valley":["California","Sonoma County"],"sonoma coast":["California","Sonoma County"],"sonoma valley":["California","Sonoma County"],"bennett valley":["California","Sonoma County"],"knights valley":["California","Sonoma County"],"rockpile":["California","Sonoma County"],"paso robles":["California","Central Coast"],"monterey":["California","Central Coast"],"monterey county":["California","Central Coast"],"santa lucia highlands":["California","Central Coast"],"arroyo seco":["California","Central Coast"],"santa cruz mountains":["California","Central Coast"],"edna valley":["California","Central Coast"],"santa maria valley":["California","Central Coast"],"santa barbara county":["California","Central Coast"],"sta rita hills":["California","Central Coast"],"mount harlan":["California","Central Coast"],"san benito county":["California","Central Coast"],"king city":["California","Central Coast"],"anderson valley":["California","Mendocino"],"potter valley":["California","Mendocino"],"yorkville highlands":["California","Mendocino"],"mendocino county":["California","Mendocino"],"red hills lake county":["California","Lake County"],"red hills":["California","Lake County"],"high valley":["California","Lake County"],"amador county":["California","Sierra Foothills"],"el dorado county":["California","Sierra Foothills"],"calaveras county":["California","Sierra Foothills"],"oregon":["Oregon",0],"willamette valley":["Oregon"],"columbia gorge":["Oregon"],"eola amity hills":["Oregon","Willamette Valley"],"salem":["Oregon","Willamette Valley"],"washington":["Washington",0],"columbia valley":["Washington"],"red mountain":["Washington","Columbia Valley"],"virginia":["Virginia",0],"monticello":["Virginia"],"texas":["Texas",0],"texas high plains":["Texas"],"finger lakes":["New York"],"hawaii":["Hawaii",0],"bordeaux":["Bordeaux",0],"bordeaux superieur":["Bordeaux"],"medoc":["Bordeaux"],"blaye cotes de bordeaux":["Bordeaux"],"cotes de bordeaux":["Bordeaux"],"graves":["Bordeaux"],"saint emilion grand cru":["Bordeaux"],"pessac leognan":["Bordeaux"],"pauillac":["Bordeaux","Médoc"],"haut medoc":["Bordeaux","Médoc"],"margaux":["Bordeaux","Médoc"],"saint julien":["Bordeaux","Médoc"],"saint estephe":["Bordeaux","Médoc"],"bourgogne":["Burgundy",0],"burgundy":["Burgundy",0],"beaujolais":["Burgundy"],"chablis":["Burgundy"],"macon villages":["Burgundy"],"cremant de bourgogne":["Burgundy"],"rully":["Burgundy"],"mercurey":["Burgundy"],"fixin":["Burgundy"],"cote de brouilly":["Burgundy","Beaujolais"],"brouilly":["Burgundy","Beaujolais"],"fleurie":["Burgundy","Beaujolais"],"rhone valley":["Rhône",0],"cotes du rhone":["Rhône"],"cotes du rhone villages":["Rhône"],"chateauneuf du pape":["Rhône"],"gigondas":["Rhône"],"vacqueyras":["Rhône"],"crozes hermitage":["Rhône"],"cotes du rhone villages seguret":["Rhône","Côtes-du-Rhône-Villages"],"loire valley":["Loire",0],"val de loire":["Loire",0],"upper loire":["Loire"],"touraine":["Loire"],"chinon":["Loire"],"sancerre":["Loire"],"vouvray":["Loire"],"pouilly fume":["Loire"],"menetou salon":["Loire"],"bourgueil":["Loire"],"saint nicolas de bourgueil":["Loire"],"muscadet sevre et maine":["Loire"],"languedoc roussillon":["Languedoc-Roussillon",0],"languedoc":["Languedoc-Roussillon",0],"corbieres":["Languedoc-Roussillon"],"minervois":["Languedoc-Roussillon"],"cabardes":["Languedoc-Roussillon"],"saint chinian":["Languedoc-Roussillon"],"fitou":["Languedoc-Roussillon"],"pays d oc":["Languedoc-Roussillon"],"coteaux de peyriac":["Languedoc-Roussillon"],"coteaux de murviel":["Languedoc-Roussillon"],"cotes catalanes":["Languedoc-Roussillon"],"rivesaltes":["Languedoc-Roussillon"],"cite de carcassonne":["Languedoc-Roussillon"],"south west france":["South West France",0],"gaillac":["South West France"],"cahors":["South West France"],"madiran":["South West France"],"jurancon":["South West France"],"cotes du lot":["South West France"],"cotes du tarn":["South West France"],"champagne":["Champagne",0],"champagne premier cru":["Champagne"],"champagne grand cru":["Champagne"],"cotes de provence":["Provence"],"bandol":["Provence"],"vin de france":["France (general)",0],"piemonte":["Piedmont",0],"piedmont":["Piedmont",0],"barolo":["Piedmont"],"langhe":["Piedmont"],"barbera d asti":["Piedmont"],"nebbiolo d alba":["Piedmont"],"barbera d alba":["Piedmont"],"dolcetto di diano d alba":["Piedmont"],"dolcetto d asti":["Piedmont"],"grignolino d asti":["Piedmont"],"grignolino del monferrato casalese":["Piedmont"],"moscato d asti":["Piedmont"],"cortese dell alto monferrato":["Piedmont"],"alta langa":["Piedmont"],"toscana":["Tuscany",0],"tuscany":["Tuscany",0],"brunello di montalcino":["Tuscany"],"chianti":["Tuscany"],"chianti classico":["Tuscany"],"chianti colli senesi":["Tuscany"],"bolgheri superiore":["Tuscany"],"lucca":["Tuscany"],"terre siciliane":["Sicily"],"sicilia":["Sicily",0],"etna":["Sicily"],"puglia":["Puglia",0],"salento":["Puglia"],"montepulciano d abruzzo":["Abruzzo"],"cerasuolo d abruzzo":["Abruzzo"],"trebbiano d abruzzo":["Abruzzo"],"veneto":["Veneto",0],"prosecco":["Veneto"],"delle venezie":["Veneto"],"colli euganei fior d arancio":["Veneto"],"garda":["Veneto"],"lugana":["Veneto"],"lazio":["Lazio",0],"atina":["Lazio"],"roma":["Lazio"],"est est est di montefiascone":["Lazio"],"colli bolognesi":["Emilia-Romagna"],"colli di faenza":["Emilia-Romagna"],"romagna":["Emilia-Romagna"],"pompeiano":["Emilia-Romagna"],"sudtirol alto adige":["Trentino-Alto Adige"],"valtellina superiore":["Lombardy"],"friuli venezia giulia":["Friuli"],"venezia giulia":["Friuli"],"campania irpinia":["Campania"],"aglianico del vulture":["Basilicata"],"vino d italia":["Italy (general)",0],"rioja":["Rioja",0],"rioja alavesa":["Rioja"],"rioja alta":["Rioja"],"ribera del duero":["Castilla y León"],"toro":["Castilla y León"],"rueda":["Castilla y León"],"bierzo":["Castilla y León"],"dop cebreros":["Castilla y León"],"castilla":["Castilla y León",0],"terra alta":["Catalonia"],"montsant":["Catalonia"],"catalunya":["Catalonia",0],"navarra":["Navarra",0],"la mancha":["Castilla-La Mancha"],"valdepenas":["Castilla-La Mancha"],"jumilla":["Murcia"],"alicante":["Valencia"],"valencia":["Valencia",0],"el terrerazo":["Valencia"],"ribeira sacra":["Galicia"],"rias baixas":["Galicia"],"monterrei":["Galicia"],"ribeiro":["Galicia"],"carinena":["Aragón"],"aragon":["Aragón",0],"mendoza":["Mendoza",0],"lujan de cuyo":["Mendoza"],"gualtallary":["Mendoza"],"uco valley":["Mendoza"],"las compuertas":["Mendoza"],"vista flores":["Mendoza"],"san rafael":["Mendoza"],"patagonia":["Patagonia",0],"south australia":["South Australia",0],"barossa valley":["South Australia"],"wrattonbully":["South Australia"],"victoria":["Victoria",0],"central victoria":["Victoria"],"central valley":["Central Valley",0],"colchagua valley":["Central Valley"],"cachapoal valley":["Central Valley"],"maipo valley":["Central Valley"],"apalta valley":["Central Valley","Colchagua Valley"],"casablanca valley":["Aconcagua"],"san antonio valley":["Aconcagua"],"marlborough":["Marlborough",0],"central otago":["Central Otago",0],"bannockburn":["Central Otago"],"douro":["Douro",0],"porto":["Douro"],"niederosterreich":["Lower Austria",0],"wachau":["Lower Austria"],"weinviertel":["Lower Austria"],"kremstal":["Lower Austria"],"galilee":["Galilee",0],"lower galilee":["Galilee"]};
// ---- Taste profile ----
var TPAL=['#c4425c','#c49434','#7f65bd','#6a9c48','#d4788f','#3a8fd4'],TOTHER='#6b6257',TP=null,PREV=null;
var TDIM=[['country','Countries'],['region','Regions'],['area','Areas'],['type','Wine types'],['grape','Grapes'],['flavor','Flavors']],TRANK={country:1,region:2,area:3};
function rPath(e){if(e._rp)return e._rp;var raw=String(e.region||'').trim(),p,gen=false;
  if(!raw)p=['Not listed'];else{var parts=raw.split(','),nm=parts[0].trim(),m=RMAP[norm(nm)];
    if(!m&&parts.length>1){var lp=parts[parts.length-1].trim(),m2=RMAP[norm(lp)];if(m2)m=[m2[0],m2[1]===0?lp:(m2[1]||lp)]}
    if(!m)p=[nm];else if(m[1]===0){p=[m[0]];gen=true}else{p=[m[0]];if(m[1])p.push(m[1]);else if(norm(nm)!==norm(m[0]))p.push(nm)}}
  p.gen=gen;e._rp=p;return p}
function tKey(e,d){if(d==='grape')return tGrape(e);if(d==='country')return e.country||'Not listed';if(d==='type')return e.wine_type||'Not listed';
  var p=rPath(e);if(d==='region')return p[0];return p[1]||(p.gen?p[0]+' (general)':p[0])}
function tSet(){return CACHE.filter(function(e){return TP.f.every(function(f){var k=tKey(e,f.d);return f.other?f.keys.indexOf(k)>=0:k===f.k})})}
function tGroups(set,d){var m={};set.forEach(function(e){var k=tKey(e,d);(m[k]=m[k]||[]).push(e)});
  var arr=Object.keys(m).map(function(k){return {k:k,n:m[k].length,avg:tAvg(m[k])}}).sort(function(a,b){return b.n-a.n||a.k.localeCompare(b.k)});
  var top=arr.slice(0,6),rest=arr.slice(6);if(rest.length){var n=0,keys=[];rest.forEach(function(x){n+=x.n;keys.push(x.k)});top.push({k:'Other ('+rest.length+')',n:n,avg:tAvg(set.filter(function(e){return keys.indexOf(tKey(e,d))>=0})),other:true,keys:keys})}
  return top}
function tAvail(){var used=TP.f.filter(function(f){return !f.other}).map(function(f){return f.d}),hi=0;used.forEach(function(d){if(TRANK[d]>hi)hi=TRANK[d]});
  return TDIM.filter(function(t){return used.indexOf(t[0])<0&&!(TRANK[t[0]]&&TRANK[t[0]]<hi)})}
function sideOpen(){if(!PREV)PREV={S:S,MENU:MENU,y:scrollY};S=null;MENU=null}
function sideBack(){var p=PREV;PREV=null;TP=null;if(p&&p.S){S=p.S;render();setTimeout(function(){scrollTo(0,p.y)},0)}else if(p&&p.MENU){MENU=p.MENU;renderMenu();setTimeout(function(){scrollTo(0,p.y)},0)}else{document.getElementById('out').innerHTML='';scrollTo(0,0)}}
function showTaste(){sideOpen();TP={d:'country',f:[]};renderTaste()}
var TRT={'cabernet sauvignon':[3,4.5,4.5,4,4,2],'cabernet franc':[3.5,3,3,3,2.5,3],'merlot':[3,4,3,4,3.5,2],'pinot noir':[4,2.5,2,3.5,2.5,2.5],'syrah':[3,4.5,3.5,4,3,3],'shiraz':[3,4.5,3.5,4.5,3.5,2],'zinfandel':[3,4,3,5,3,1.5],'primitivo':[3,4,3,5,2.5,2],'malbec':[3,4,3.5,4.5,3,1.5],'tempranillo':[3,3.5,3.5,3,4,3],'sangiovese':[4,3,3.5,3,2.5,3],'nebbiolo':[4.5,3.5,5,2.5,2.5,3.5],'grenache':[2.5,3.5,2.5,4.5,2,2],'garnacha':[2.5,3.5,2.5,4.5,2,2],'mourvedre':[3,4,4,3,2.5,4],'monastrell':[3,4,4,4,2.5,3],'carmenere':[3,3.5,3,3.5,3,2.5],'barbera':[4.5,3,2,4,2,2],'gamay':[4,2,1.5,4,1,2],'petite sirah':[3,5,5,4,3.5,2],'petit verdot':[3,4.5,4.5,3.5,3.5,2.5],'touriga nacional':[3,4,4,4,3,2.5],'montepulciano':[3,3.5,3.5,3.5,2.5,2.5],'aglianico':[4,4,5,3,3,3.5],'tannat':[3.5,4.5,5,3,3,3],'pinotage':[3,4,3,3.5,3,4],'carignan':[3.5,3.5,3,3.5,2,3],'dolcetto':[3,3,3,3.5,1.5,2],'mencía':[3.5,3,2.5,3.5,2,2.5],'saperavi':[4,4.5,4,4,2.5,3],'red blend':[3,4,3.5,4,3,2],'bordeaux blend':[3.5,4,4,3,3.5,3],'rhône blend':[3,4,3,4,2,3],'other red':[3,3.5,3,3.5,2.5,2.5],
'riesling':[5,2,1,4,1,2],'chardonnay':[3,4,1,3.5,4,1.5],'sauvignon blanc':[4.5,2,1,4,1,2],'pinot grigio':[3.5,2.5,1,3,1,1],'pinot gris':[3.5,3,1,3.5,1,1.5],'chenin blanc':[4.5,3,1,3.5,2,2.5],'gruner veltliner':[4,2.5,1,3,1,2],'viognier':[2.5,4,1,4.5,2,1.5],'gewurztraminer':[2,3.5,1,4.5,1,2],'albarino':[4.5,2,1,3.5,1,1.5],'moscato':[2.5,2,1,5,1,1],'verdejo':[4,2.5,1,3.5,1,1.5],'muscadet':[4.5,1.5,1,2.5,1,2],'white bordeaux':[4,3,1,3,2.5,2],'white rioja':[3.5,3,1,3,3,2.5],'other white':[3.5,2.5,1,3.5,1.5,1.5],'sparkling':[4.5,2,1,3,1.5,2.5],'rosé':[3.5,2,1,4,1,1.5],'dessert & fortified':[3,4.5,1.5,5,2,2],'dessert':[3,4.5,1.5,5,2,2]};
var TRN=[['Acidity','Soft','Bright','brighter','softer'],['Body','Light','Full','fuller','lighter'],['Tannin','Silky','Grippy','grippier','silkier'],['Fruit','Savory','Fruity','fruitier','more savory'],['Oak','Unoaked','Oaky','oakier','less oaky'],['Funk','Clean','Funky','funkier','cleaner']];
var OLDW={France:1,Italy:1,Spain:1,Portugal:1,Germany:1,Austria:1,Greece:1,Hungary:1,Georgia:1,Slovenia:1,Croatia:1};
function traitsEst(e){var t=TRT[String(tGrape(e)).toLowerCase()];if(!t)return null;t=t.slice();var red=!/White|Sparkling|Ros|Dessert|Fortified/.test(e.wine_type||'');
  if(OLDW[e.country]){t[5]+=0.5;t[3]-=0.5}else if(e.country){t[3]+=0.3;if(red||/chardonnay/i.test(tGrape(e)))t[4]+=0.3}
  return t.map(function(v){return Math.max(1,Math.min(5,v))})}
var VT={v:{},t:{}},VTP=null;
function loadVT(){return fetch('/api/tastes',{cache:'no-store'}).then(function(r){return r.json()}).then(function(j){if(j&&j.t){VT=j;VTP=null;if(TP&&TP.d==='flavor'&&document.querySelector('.tp .tabs'))renderTaste()}}).catch(function(){})}
loadVT();
function vtWid(u){u=String(u||'');var m=u.match(/\/w\/(\d+)/);if(m)return m[1];m=u.match(/\/wines\/(\d+)/);return m?VT.v[m[1]]:null}
function tasteOf(e){var w=e&&vtWid(e.wine_url);return w?VT.t[w]||null:null}
function vtTot(d){var n=0;for(var g in d.g)n+=d.g[g];return n}
var VFRUIT=['black_fruit','red_fruit','citrus_fruit','tree_fruit','tropical_fruit','dried_fruit'];
function vtShares(d){var n=vtTot(d),g=d.g,f=0;if(n<10)return null;VFRUIT.forEach(function(k){f+=g[k]||0});return [f/n,(g.oak||0)/n,((g.earth||0)+(g.microbio||0))/n]}
function vtPct(){if(VTP)return VTP;var cols=[[],[],[]];for(var w in VT.t){var x=vtShares(VT.t[w]);if(x)x.forEach(function(v,i){cols[i].push(v)})}cols.forEach(function(c){c.sort(function(a,b){return a-b})});VTP=cols;return cols}
function vtRank(c,v){if(c.length<2)return 3;var lo=0,hi=c.length;while(lo<hi){var md=(lo+hi)>>1;if(c[md]<v)lo=md+1;else hi=md}return 1+4*lo/(c.length-1)}
function traitsOf(e){var t=traitsEst(e),d=tasteOf(e);if(!d)return t;var s=d.s&&d.s[4]>=10?d.s:null,x=vtShares(d);if(!s&&!x)return t;
  if(!t){if(!(s&&x))return null;t=[3,3,1.5,3,3,3]}t=t.slice();
  if(s){if(s[0]!=null)t[0]=s[0];if(s[1]!=null)t[1]=s[1];if(s[2]!=null)t[2]=s[2]}
  if(x){var P=vtPct();t[3]=vtRank(P[0],x[0]);t[4]=vtRank(P[1],x[1]);t[5]=vtRank(P[2],x[2])}
  t=t.map(function(v){return Math.max(1,Math.min(5,v))});t.viv=true;return t}
function dvRow(label,w){var c=w>=0?'#4ade80':'#ef4444',wd=Math.max(1.5,Math.min(50,Math.abs(w)/0.5*50));return '<span>'+esc(label)+'</span><span class="dv"><i style="'+(w>=0?'left:50%':'right:50%')+';width:'+wd.toFixed(1)+'%;background:'+c+'"></i></span><span class="dvx" style="color:'+c+'">'+(w>=0?'+':'−')+Math.abs(w).toFixed(2)+'</span>'}
function notesHtml(set){var R=[],fav=[];set.forEach(function(e){if(e.your_rating==null)return;var d=tasteOf(e);if(!d||!d.k||!d.k.length)return;var n=vtTot(d);if(n<10)return;var m={},top=[];d.k.forEach(function(k){var nm=String(k[0]).toLowerCase();m[nm]=(m[nm]||0)+k[1]/n;if(top.length<5&&top.indexOf(nm)<0)top.push(nm)});R.push({m:m,top:top,r:Number(e.your_rating)})});
  var h='<div class="st" style="margin-top:18px">Tasting notes that move your score</div>';
  if(R.length<15)return h+'<div class="pn">'+(Object.keys(VT.t).length?'Not enough of these wines have Vivino tasting notes yet.':'Tasting notes are still loading.')+'</div>';
  var my=0;R.forEach(function(x){my+=x.r});my/=R.length;var A={};R.forEach(function(x,ix){x.top.forEach(function(k){(A[k]=A[k]||[]).push(ix)})});
  var minN=Math.max(8,Math.round(R.length*0.04)),C=[];Object.keys(A).forEach(function(k){var L=A[k];if(L.length<minN||R.length-L.length<minN)return;var a=0;L.forEach(function(ix){a+=R[ix].r});a/=L.length;var b=(my*R.length-a*L.length)/(R.length-L.length);C.push([k,(a-b)*L.length/(L.length+10),L.length])});
  C.sort(function(a,b){return b[1]-a[1]});var up=C.filter(function(c){return c[1]>=0.03}).slice(0,6),dn=C.filter(function(c){return c[1]<=-0.03}).slice(-5);
  if(!up.length&&!dn.length)return h+'<div class="pn">No tasting note stands out here yet.</div>';
  h+='<div class="dvg dvn">'+up.concat(dn).map(function(c){return dvRow(c[0].charAt(0).toUpperCase()+c[0].slice(1),c[1])}).join('')+'</div>';
  h+='<div class="pn" style="margin-top:8px">How much higher or lower you rate wines when it’s one of drinkers’ top 5 notes, versus your other wines. A full bar would be half a point. Based on Vivino drinkers’ notes for '+R.length+' of your rated wines.</div>';
  var F=R.filter(function(x){return x.r>=4});if(F.length>=5){var av={};F.forEach(function(x){for(var k in x.m)av[k]=(av[k]||0)+x.m[k]/F.length});var top=Object.keys(av).sort(function(a,b){return av[b]-av[a]}).slice(0,8);
    h+='<div class="st" style="margin-top:14px">Your 4.0+ wines most often taste of</div><div class="tags" style="min-height:0">'+top.map(function(k){return '<span class="tag">'+esc(k)+'</span>'}).join('')+'</div>'}
  return h}
function moveHtml(set){var R=[];var NV=0;set.forEach(function(e){if(e.your_rating==null)return;var t=traitsOf(e);if(t){R.push({t:t,r:Number(e.your_rating)});if(t.viv)NV++}});
  var h='<div class="st" style="margin-top:6px">What moves your score</div>';
  if(R.length<8)return h+'<div class="pn">Rate a few more wines here to see what moves your score.</div>';
  var n=TRN.length,lam=3,mu=0,m=[],a,b,j;R.forEach(function(x){mu+=x.r});mu/=R.length;
  for(j=0;j<n;j++){var sm=0;R.forEach(function(x){sm+=x.t[j]});m.push(sm/R.length)}
  var M=[];for(a=0;a<n;a++){var row=[];for(b=0;b<n;b++){var v=a===b?lam:0;R.forEach(function(x){v+=(x.t[a]-m[a])*(x.t[b]-m[b])});row.push(v)}var bv=0;R.forEach(function(x){bv+=(x.t[a]-m[a])*(x.r-mu)});row.push(bv);M.push(row)}
  for(var c=0;c<n;c++){var pv=c;for(a=c+1;a<n;a++)if(Math.abs(M[a][c])>Math.abs(M[pv][c]))pv=a;var tmp=M[c];M[c]=M[pv];M[pv]=tmp;
    for(a=0;a<n;a++)if(a!==c){var f=M[a][c]/M[c][c];for(b=0;b<=n;b++)M[a][b]-=f*M[c][b]}}
  var W=M.map(function(r,i){return r[n]/r[i]}),mx=Math.max.apply(null,W.map(function(w){return Math.abs(w)}));
  if(!(mx>0.005))return h+'<div class="pn">The wines here are too alike in style to tell what moves your score.</div>';
  var sse=0,sst=0;R.forEach(function(x){var pr=mu;for(j=0;j<n;j++)pr+=W[j]*(x.t[j]-m[j]);sse+=(x.r-pr)*(x.r-pr);sst+=(x.r-mu)*(x.r-mu)});var r2=sst>0?Math.max(0,1-sse/sst):0,pc=Math.round(r2*100);
  var ord=W.map(function(w,i){return i}).sort(function(x,y){return W[y]-W[x]});
  h+='<div class="pn" style="margin:0 0 8px">Style explains '+(pc<1?'under 1%':'about '+pc+'%')+' of the differences in your ratings here.</div>';
  h+='<div class="dvg">'+ord.map(function(i){return dvRow(TRN[i][0],W[i])}).join('')+'</div>';
  return h+'<div class="pn" style="margin-top:8px">Rating points per step up the 1–5 scale, with the other traits held equal. A full bar would be half a point. Based on '+R.length+' rated wines: '+NV+' from Vivino drinkers’ votes, the rest estimated from grape and region.</div>'}
function traitHtml(set){var all=[],love=[],top=[];set.forEach(function(e){var t=traitsOf(e);if(!t)return;all.push(t);if(e.your_rating!=null&&e.your_rating>=4)love.push(t);if(e.your_rating!=null&&e.your_rating>=4.5)top.push(t)});
  if(all.length<5)return '';var mean=function(L,i){var s=0;L.forEach(function(t){s+=t[i]});return s/L.length},showL=love.length>=5,showT=top.length>=5,up=[],dn=[];
  var h='<div class="st" style="margin-top:16px">Your style</div><div class="trl"><span><i class="trd o"></i>All wines ('+all.length+')</span>'+(showL?'<span><i class="trd f"></i>4.0+ ('+love.length+')</span>':'')+(showT?'<span><i class="trd t"></i>4.5+ ('+top.length+')</span>':'')+'</div>';
  TRN.forEach(function(n,i){var a=mean(all,i),b=showL?mean(love,i):null,c=showT?mean(top,i):null,pa=(a-1)/4*100,pb=b!=null?(b-1)/4*100:null,pc=c!=null?(c-1)/4*100:null,d=b!=null?b-a:0,ext=[pa,pb,pc].filter(function(v){return v!=null}),lo=Math.min.apply(null,ext),hi=Math.max.apply(null,ext);
    if(d>=0.12)up.push(n[3]);else if(d<=-0.12)up.push(n[4]);
    h+='<div class="trr"><div class="trh"><b>'+n[0]+'</b></div><div class="trt">'+(ext.length>1?'<i class="trln" style="left:'+lo+'%;width:'+(hi-lo)+'%"></i>':'')+'<i class="trd o" style="left:'+pa+'%" title="Everything: '+a.toFixed(1)+' of 5"></i>'+(pb!=null?'<i class="trd f" style="left:'+pb+'%" title="Your favorites: '+b.toFixed(1)+' of 5"></i>':'')+(pc!=null?'<i class="trd t" style="left:'+pc+'%" title="Your 4.5+ wines: '+c.toFixed(1)+' of 5"></i>':'')+'</div><div class="tre"><span>'+n[1]+'</span><span>'+n[2]+'</span></div></div>'});
  if(showL)h+='<div class="pn" style="margin-top:6px">'+(up.length?'Your favorites lean '+(up.length>1?up.slice(0,-1).join(', ')+(up.length>2?',':'')+' and '+up[up.length-1]:up[0])+'.':'Your favorites look like everything else you drink.')+' From Vivino drinkers’ votes where available, otherwise estimated from grape and region.</div>';
  else h+='<div class="pn" style="margin-top:6px">From Vivino drinkers’ votes where available, otherwise estimated from grape and region. Rate more wines here to see where your favorites land.</div>';
  return h}
function renderTaste(){var set=tSet(),rated=set.filter(function(e){return e.your_rating!=null}),avg=tAvg(set),free=tAvail();
  if(!free.some(function(t){return t[0]===TP.d})&&free.length)TP.d=free[0][0];
  var G=free.length&&TP.d!=='flavor'?tGroups(set,TP.d):[];TP.G=G;
  var h='<button class="back" onclick="sideBack()">← Back</button><div class="card tp">';
  h+='<div class="crumbs"><button onclick="tCrumb(0)">Your taste</button>'+TP.f.map(function(f,i){return ' › <button onclick="tCrumb('+(i+1)+')">'+esc(f.other?'Other':f.k)+'</button>'}).join('')+'</div>';
  h+='<div class="tph"><div><b>'+set.length+'</b><span>wines</span></div><div><b>'+rated.length+'</b><span>rated</span></div><div><b style="color:'+(avg!=null?scoreColor(avg):'#e8dcc8')+'">'+(avg!=null?avg.toFixed(2):'—')+'</b><span>your avg</span></div></div>';
  h+='<div class="tabs">'+free.map(function(t){return '<button class="'+(t[0]===TP.d?'on':'')+'" onclick="tDim(\''+t[0]+'\')">'+t[1]+'</button>'}).join('')+'</div>';
  if(G.length){h+=pieSvg(G,set.length)+'<div class="tlg"><div class="tlh"><span></span><span></span><span>Share</span><span>Your avg</span></div>'+G.map(function(x,i){return '<button class="tli" onclick="tPick('+i+')"><span class="sw2" style="background:'+(x.other?TOTHER:TPAL[i])+'"></span><span class="tln">'+esc(x.k)+'</span><span class="tlc">'+x.n+' · '+Math.round(100*x.n/set.length)+'%</span><span class="tla"'+(x.avg!=null?' style="color:'+scoreColor(x.avg)+'"':'')+'>'+(x.avg!=null?x.avg.toFixed(1):'—')+'</span></button>'}).join('')+'</div><div class="pn">Tap a slice or row to dig in.</div>'}
  if(TP.d==='flavor')h+=moveHtml(set)+notesHtml(set);
  h+=traitHtml(set);
  if(TP.f.length){var lf=TP.f[TP.f.length-1];h+='<div class="st" style="margin-top:16px">Try next in '+esc(lf.other?'this group':lf.k)+'</div><div id="trynext" data-k="'+esc(tryKey())+'"><div class="srch"><span class="dot"></span>Finding ideas…</div></div>'}
  if(TP.f.length){var L=set.slice().sort(function(a,b){return (b.your_rating==null?-1:b.your_rating)-(a.your_rating==null?-1:a.your_rating)});
    h+='<div class="st" style="margin-top:16px">Wines ('+L.length+')</div>'+L.slice(0,40).map(function(e){var nm=norm(e.wine_name).indexOf(norm(e.winery))===0?e.wine_name:e.winery+' '+e.wine_name;return '<div class="si"><span>'+esc(nm)+(e.vintage?' '+e.vintage:'')+'</span><span class="sr"'+(e.your_rating!=null?' style="color:'+scoreColor(e.your_rating)+'"':'')+'>'+(e.your_rating!=null?e.your_rating.toFixed(1):'—')+'</span></div>'}).join('')+(L.length>40?'<div class="pn">Showing your top 40.</div>':'')}
  document.getElementById('out').innerHTML=h+'</div>';scrollTo(0,0);if(TP.f.length)loadTry(set)}
function tDim(d){TP.d=d;renderTaste()}
function tPick(i){var x=TP.G[i];if(!x)return;TP.f.push(x.other?{d:TP.d,other:true,keys:x.keys}:{d:TP.d,k:x.k});renderTaste()}
function tCrumb(n){TP.f=TP.f.slice(0,n);renderTaste()}
// ---- Your cellar ----
var CROWS=[];
function cellarCountAll(){var n=0;CELLAR.forEach(function(e){n+=Number(e.cellar_count||1)});return n}
function cellarLink(){var b=document.getElementById('clink');if(b)b.textContent='▤ Your cellar ('+cellarCountAll()+')'}
function isDisplayOnly(r){var e=r.e||r,p=(typeof PROFILE!=='undefined'&&PROFILE.display_only)||'';if(!p)return false;try{return new RegExp(p,'i').test((e.winery||'')+' '+(e.wine_name||''))}catch(x){return false}}
function showCellar(){sideOpen();
  CROWS=CELLAR.map(function(e,i){var read={winery:e.winery||'',wine_name:e.wine_name||'',vintage:e.vintage?Number(e.vintage):null,region:e.region||'',grape:''},ms=matchLabel(read,IDX),v=verdict(ms);
    var st={data:'',read:read,matches:ms,verdict:v,pick:(ms.length&&ms[0].score>=0.7)?0:-1,vintage:read.vintage,ms:0,model:'',note:'',fromCellar:true,userPicked:true};
    var id=identityOf(st),p=predict(id,CACHE),dw=drinkWindow(id,p),u=dw?(dw.past?0:dw.hold?2:1):3;return {i:i,e:e,st:st,id:id,p:p,dw:dw,u:u}});
  var L=CROWS.slice().sort(function(a,b){return a.u-b.u||b.p.score-a.p.score}),n=cellarCountAll();
  var h='<button class="back" onclick="sideBack()">← Back</button><div class="card tp"><div class="st">Your cellar</div><div class="tph"><div><b>'+n+'</b><span>bottles</span></div><div><b>'+CELLAR.length+'</b><span>wines</span></div><div><b style="color:#ef4444">'+L.filter(function(r){return r.u===0&&!isDisplayOnly(r)}).length+'</b><span>past window</span></div></div>';
  if(!L.length)h+='<div class="su">Nothing in your cellar list.</div>';
  var LD=L.filter(isDisplayOnly),LN=L.filter(function(r){return !isDisplayOnly(r)});
  function rowH(r){var h='';var e=r.e,nm=norm(e.wine_name).indexOf(norm(e.winery))===0?e.wine_name:e.winery+' '+e.wine_name,dc=r.u===0?'#ef4444':r.u===1?'#4ade80':r.u===2?'#facc15':'#8a7d6a',dt=r.dw?(r.u===0?'Past its window':r.u===1?'Drink now · '+r.dw.text:'Hold until '+r.dw.text.split('–')[0]):'No drink window';
    h+='<button class="cli" onclick="openCellar('+r.i+')"><span class="clt"><b>'+esc(nm)+(e.vintage?' '+e.vintage:'')+'</b><span style="color:'+dc+'">'+esc(dt)+'</span>'+(e.locs&&Object.keys(e.locs).some(function(l){return l})?'<span class="cll">'+Object.keys(e.locs).map(function(l){return esc(locName(l))+' ×'+e.locs[l]}).join(' · ')+'</span>':'')+'</span>'+(Number(e.cellar_count||1)>1?'<span class="clc">×'+e.cellar_count+'</span>':'')+'<span class="wls" style="color:'+scoreColor(r.p.score)+'">'+r.p.score.toFixed(1)+'<small class="cfm">'+(r.p.tier===1?'†':{high:'★★★',medium:'★★',low:'★'}[r.p.confidence]||'')+'</small></span></button>';return h}
  LN.forEach(function(r){h+=rowH(r)});if(LD.length){h+='<div class="cdiv">✦ Display only ✦</div>';LD.forEach(function(r){h+=rowH(r).replace('class="cli"','class="cli cdo"')})}
  document.getElementById('out').innerHTML=h+'<div class="pn" style="margin-top:8px">Most urgent first. Tap a wine for its full card.<br>★★★ high · ★★ medium · ★ low confidence · † your previous score</div></div>';scrollTo(0,0)}
function openCellar(i){var r=CROWS.filter(function(x){return x.i===i})[0];if(!r)return;S=r.st;S.p2=null;render();scrollTo(0,0)}
// ---- Home + image zoom ----
function goHome(){PREV=null;TP=null;MENU=null;S=null;var o=document.getElementById('out');if(o)o.innerHTML='';var q=document.getElementById('tq');if(q)q.value='';scrollTo(0,0)}
document.addEventListener('click',function(e){var t=e.target;if(!t||!t.classList||!t.classList.contains('thumb')||!t.src)return;var d=document.createElement('div');d.id='imov';d.innerHTML='<img src="'+t.src+'"'+(t.classList.contains('limo')?' class="limo"':'')+'><div class="imx">Tap anywhere to close</div>';d.onclick=function(){d.remove()};document.body.appendChild(d)});
// ---- Winer quips ----
var QUIPS=["Swirl first. Opinions later.","A Napa Cab? How… predictable. Pour me one anyway.","Life’s too short for boxed Chardonnay.","Decant your expectations.","A screw cap? Bold choice. I respect it. Barely.","Notes of cherry, leather, and quiet judgment.","It’s not a drinking problem. It’s a tasting practice.","Merlot deserves an apology.","Hold it by the stem. We’re not animals.","Breathe. You and the wine.","Pairs beautifully with a strong opinion.","Oak is a seasoning, not a personality.","Rosé all day? Fine. Discerningly.","Pinot Noir: high maintenance, worth it.","Sip slower. Judge faster.","Tannins build character.","That’s not a stain. That’s a tasting note.","Old World wine, New World snob.","Trust your palate. Then check mine.","Two glasses in, everything is “complex.”","Pour to the widest point of the glass. Not the rim.","Chilled reds are a lifestyle.","Your cellar called. It feels neglected.","Every bottle deserves a second opinion. Mine.","Vintage matters. So does who you share it with.","“Hints of pencil shavings.” Yes, that’s a compliment.","Don’t judge a wine by its label. That’s my job.","A good wine list is a menu of excuses.","Legs are not a tasting note.","Terroir: French for “I paid extra.”","Every glass is half full if you pour correctly.","Sniff. Swirl. Sip. Smirk.","Riesling isn’t sweet. You’re just unprepared.","A cheap bottle is an expensive lesson.","Let it breathe. It’s been cooped up for years.","Corked wine is a tragedy. Unopened wine is worse.","The sommelier is judging you. So am I.","Some wines age gracefully. Take notes.","“Fruit-forward” is not a personality either.","That decanter isn’t decorative. Use it.","Bordeaux blends: a committee that actually works.","Price is a suggestion. Taste is the verdict.","In vino veritas. In boxed wine, regret.","If it says “table wine,” leave it at the table.","The finish is long. So is my list of complaints.","Cabernet: the little black dress of the cellar.","Zinfandel walked so your palate could run.","Swirl with purpose. Someone is watching."];
var QI=-1;
function quipPool(){var p=QUIPS.slice();try{if(IDX&&IDX.list)p.push(IDX.list.length+' wines rated, and you still say “it’s nice.”');var c=cellarCountAll();if(c)p.push(c+' bottles in the cellar, and you’re looking at your phone?')}catch(e){}return p}
function newQuip(){var el=document.getElementById('quipt');if(!el)return;var p=quipPool(),i;do{i=Math.floor(Math.random()*p.length)}while(p.length>1&&i===QI);QI=i;
  el.style.opacity=0;setTimeout(function(){el.textContent=p[i];el.style.opacity=1;fitQuip()},180)}
function fitQuip(){var q=document.querySelector('.quip'),b=document.body;if(!q||!b||!b.classList.contains('home'))return;q.style.boxSizing='border-box';q.style.minHeight='0px';var d=Math.floor(innerHeight-b.getBoundingClientRect().height);q.style.minHeight=d>0?Math.floor(q.getBoundingClientRect().height+d)+'px':'0px'}addEventListener('resize',fitQuip);addEventListener('load',fitQuip);if(document.body)new MutationObserver(function(){requestAnimationFrame(fitQuip)}).observe(document.body,{attributes:true,attributeFilter:['class']});
(function(){var o=document.getElementById('out'),was=false;function u(){var h=!o.innerHTML.trim();if(h&&!was)newQuip();was=h}u();new MutationObserver(u).observe(o,{childList:true})})();
// ---- Your tasting note ----
function tnotes(){try{return JSON.parse(localStorage.getItem('tnote')||'{}')||{}}catch(e){return {}}}
function redrawFull(){var id=identity(),p=predict(id,CACHE),el=document.getElementById('full');if(el)el.innerHTML=fullCard(id,p)}
function setFull(el,h){if(S&&S.tnOpen)return;el.innerHTML=h}
function tnEdit(){if(!S)return;S.tnOpen=true;redrawFull();var t=document.getElementById('tnta');if(t){t.focus();t.setSelectionRange(t.value.length,t.value.length)}}
function tnCancel(){if(!S)return;S.tnOpen=false;redrawFull()}
(function(){var o=document.getElementById('out');function u(){document.body.classList.toggle('home',!o.innerHTML.trim())}u();new MutationObserver(u).observe(o,{childList:true})})();
// ---- Wine list ----
var WL=null;
function showList(keep){if(!IDX)return;var y=keep&&WL?WL.y:0;if(!keep||!WL)WL={q:'',s:'r',y:0};sideOpen();
  var h='<button class="back" onclick="sideBack()">← Back</button><div class="card"><div class="st">Your wine list</div><div id="wltab" style="display:flex;gap:6px;margin:6px 0 10px"></div><div class="tq" style="margin-top:0"><input id="wlq" placeholder="Search wine, winery, region, or year" value="'+esc(WL.q)+'" oninput="WL.q=this.value;renderList()"></div><div class="wlso" id="wlso"></div><div id="wlr"></div></div>';
  document.getElementById('out').innerHTML=h;renderList();scrollTo(0,y)}
function wlSort(s){if(WL.s===s)WL.d=WL.d?0:1;else{WL.s=s;WL.d=0}renderList()}
function srtBy(L,f,asc){var has=[],no=[];L.forEach(function(x){var v=f(x);(v==null||v===''||(typeof v==='number'&&isNaN(v))?no:has).push(x)});has.sort(function(a,b){var x=f(a),y=f(b),c=typeof x==='string'?x.localeCompare(y):x-y;return asc?c:-c});return has.concat(no)}
function tParse(s){if(!s)return null;s=String(s);if(/^\d{4}-\d\d-\d\d$/.test(s))s+='T12:00:00';else if(/^\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d)?$/.test(s))s=s.replace(' ','T')+'Z';var v=Date.parse(s);return isNaN(v)?null:v}
function bulkT(rows){var c={},b={};rows.forEach(function(e){var u=e.updated_at;if(u)c[u]=(c[u]||0)+1});for(var k in c)if(c[k]>3)b[k]=1;return b}
function actT(e,bulk){var u=e.updated_at&&e.updated_at!==e.created_at&&!bulk[e.updated_at]?e.updated_at:null,p=null,d=tParse(e.scan_date);[e.rated_at,u].forEach(function(s){var v=tParse(s);if(v!=null&&(p==null||v>p))p=v});return p==null?d:(d!=null&&d-p>1296e5?d:p)}
function dShort(t){var d=new Date(t),o={month:'short',day:'numeric'};if(d.getFullYear()!==new Date().getFullYear())o.year='numeric';return d.toLocaleDateString('en-US',o)}
function sortLinks(opts,cur,flip){return opts.map(function(o){var on=cur===o[0],lb=on&&flip&&o[2]?o[2]:o[1];return '<a class="wlink'+(on?' on':'')+'" onclick="wlSort(\''+o[0]+'\')">'+lb+(on&&!o[2]?(flip?' ↑':' ↓'):'')+'</a>'}).join(' ')}
function renderList(){if(!WL||!IDX)return;wlTabs();if(WL.f==='scan')return renderScans();var qs=norm(WL.q||'').split(' ').filter(Boolean);
  var L=IDX.list.map(function(w,i){var r=w.vintages.filter(function(v){return v.rating!=null&&v.rating!==''}).map(function(v){return Number(v.rating)}),ys=[];
    w.vintages.forEach(function(v){var y=Number(v.vintage);if(y&&ys.indexOf(y)<0)ys.push(y)});ys.sort(function(a,b){return b-a});
    return {i:i,w:w,avg:r.length?r.reduce(function(a,b){return a+b},0)/r.length:null,n:r.length,ys:ys,t:norm(w.winery+' '+w.wine_name+' '+(w.region||'')+' '+ys.join(' '))}});
  if(qs.length)L=L.filter(function(x){return qs.every(function(q){return x.t.indexOf(q)>=0})});
  var bk=bulkT(CACHE||[]),A={};(CACHE||[]).forEach(function(e){var k=norm(e.winery)+'|'+norm(e.wine_name),t=actT(e,bk);if(t!=null&&(A[k]==null||t>A[k]))A[k]=t});L.forEach(function(x){x.at=A[x.w.key]!=null?A[x.w.key]:null});
  var sk=['r','n','y','a'].indexOf(WL.s)<0?'r':WL.s;
  L=srtBy(L,sk==='r'?function(x){return x.avg}:sk==='n'?function(x){return norm(x.w.winery+' '+x.w.wine_name)}:sk==='a'?function(x){return x.at}:function(x){return x.ys[0]||null},(sk==='n')!==!!WL.d);
  var so=document.getElementById('wlso');if(so)so.innerHTML='<span class="muted">'+L.length+' of '+IDX.list.length+' wines · Sort:</span> '+sortLinks([['r','Your rating'],['n','A–Z','Z–A'],['y','Year'],['a','Recent']],sk,!!WL.d);
  var h='';L.forEach(function(x){var w=x.w,nm=norm(w.wine_name).indexOf(norm(w.winery))===0?w.wine_name:w.winery+' '+w.wine_name;
    h+='<button class="cli" onclick="openListWine('+x.i+')"><span class="clt"><b>'+esc(nm)+'</b><span class="muted" style="display:block">'+esc([w.region,x.ys.join(', '),sk==='a'&&x.at!=null?dShort(x.at):''].filter(Boolean).join(' · '))+'</span></span><span class="wls" style="color:'+(x.avg==null?'#8a7d6a':scoreColor(x.avg))+'">'+(x.avg==null?'–':x.avg.toFixed(1))+(x.n>1?'<small class="cfm">avg</small>':'')+'</span></button>'});
  var el=document.getElementById('wlr');if(el)el.innerHTML=h||'<div class="su">No wines match.</div>'}
function openListWine(i){var w=IDX.list[i];if(!w)return;if(WL)WL.y=scrollY;var y=0;w.vintages.forEach(function(v){var n=Number(v.vintage);if(n>y)y=n});y=y||null;
  var read={winery:w.winery||'',wine_name:w.wine_name||'',vintage:y,region:w.region||'',grape:''},ms=matchLabel(read,IDX),v=verdict(ms);
  S={data:'',read:read,matches:ms,verdict:v,pick:(ms.length&&ms[0].score>=0.7)?0:-1,vintage:y,ms:0,model:'',note:'',fromList:true,userPicked:true};S.p2=null;render();scrollTo(0,0)}
// ---- Expert breakdown ----
var CFULL={WS:'Wine Spectator',WA:'Wine Advocate',JS:'James Suckling',WE:'Wine Enthusiast'};
function critToggle(){if(!S||!S.p2||!S.p2.crit||!S.p2.crit.avg)return;S.p2.critOpen=!S.p2.critOpen;var id=identity(),p=predict(id,CACHE),el=document.getElementById('full');if(el)el.innerHTML=fullCard(id,p)}
function critDetail(P){var c=P.crit;if(!P.critOpen||!c||!c.avg)return '';
  var L=c.list||String(c.src||'').split(' / ').map(function(t){var m=t.match(/^(.*) (\d+)$/);return m?{a:CFULL[m[1]]||m[1],s:Number(m[2])}:null}).filter(Boolean);
  return '<div class="exd">'+L.map(function(x){return '<div><span>'+esc(CFULL[x.a]||x.a)+'</span><b>'+x.s+'</b></div>'}).join('')+'<div class="exf"><span>Average of '+L.length+' critic'+(L.length===1?'':'s')+'</span><b>'+c.avg+'</b></div>'+(c.url?'<a class="exl" href="'+esc(safeUrl(c.url))+'" target="_blank" rel="noopener">See it on Wine-Searcher ↗</a>':'')+'</div>'}
// ---- Try next (per drill-down) ----
function tryCtx(set){var path=TP.f.map(function(f){return f.other?'Other ('+(f.keys||[]).slice(0,15).join(', ')+')':f.k}).join(' > ');
  var lines=['Selection: '+path,'They have had '+set.length+' wines here; their average here is '+(tAvg(set)||0).toFixed(2)+'.'];
  ['grape','area','type'].forEach(function(d){if(TP.f.some(function(f){return f.d===d&&!f.other}))return;var G=tGroups(set,d).filter(function(g){return !g.other&&g.avg!=null}).slice(0,8);
    if(G.length>1)lines.push('By '+d+': '+G.map(function(g){return g.k+' ('+g.n+' wines, avg '+g.avg.toFixed(1)+')'}).join('; '))});
  var r=set.filter(function(e){return e.your_rating!=null}).sort(function(a,b){return b.your_rating-a.your_rating}),nm=function(e){return e.winery+' '+e.wine_name+(e.vintage?' '+e.vintage:'')+' = '+e.your_rating};
  if(r.length)lines.push('Their favourites here: '+r.slice(0,6).map(nm).join('; '));
  if(r.length>6)lines.push('Their least favourite here: '+r.slice(-3).map(nm).join('; '));
  var all=tGroups(CACHE,'grape').filter(function(g){return !g.other&&g.avg!=null&&g.n>=5});
  lines.push('Overall they love: '+all.filter(function(g){return g.avg>=3.45}).map(function(g){return g.k}).join(', ')+'. Overall they rate low: '+all.filter(function(g){return g.avg<=2.8}).map(function(g){return g.k}).join(', ')+'.');
  var prod={},app={};set.forEach(function(e){prod[e.winery]=1;var a=String(e.region||'').split(',')[0].trim();if(a)app[a]=(app[a]||0)+1});lines.push('Appellations they have already had here: '+Object.keys(app).map(function(a){return a+' ('+app[a]+')'}).slice(0,40).join(', '));lines.push('Producers they have already had here: '+Object.keys(prod).slice(0,50).join(', '));
  var lf=TP.f[TP.f.length-1];if(lf&&lf.other)lines.push('Only suggest wines from these places or grapes: '+(lf.keys||[]).join(', ')+'.');
  return lines.join('\n')}
var TRYDB={"United States":[["Paso Robles Willow Creek","area","zinfandel","Bold, ripe Zin and Rhône reds"],["Santa Rita Hills","area","pinot noir","Cool-climate, structured Pinot"],["Walla Walla Valley","area","syrah","Savory, peppery Syrah"],["Finger Lakes","area","riesling","Racy, Mosel-like Riesling"],["Ridge Vineyards","producer","zinfandel","Benchmark old-vine Zin blends"],["Eola-Amity Hills","area","pinot noir","Brighter, firmer Oregon Pinot"]],"France":[["Northern Rhône","area","syrah","Savory, peppery Syrah, not jammy"],["Cru Beaujolais (Morgon)","area","gamay","Deeper, age-worthy Gamay"],["Alsace","area","riesling","Dry, aromatic Riesling"],["Bandol","area","mourvedre","Dark, savory Mourvèdre"],["Cahors","area","malbec","Firm, old-world Malbec"],["Chinon","area","cabernet franc","Fresh, herby Cab Franc"]],"Italy":[["Primitivo di Manduria","area","primitivo","Ripe, plush Primitivo"],["Etna Rosso","area","~pinot noir","Lifted, Pinot-like volcanic red"],["Barbera d'Asti Superiore / Nizza","area","barbera","Juicy, bright Barbera"],["Valpolicella Ripasso","style","red blend","Richer, raisined Corvina"],["Salice Salentino (Negroamaro)","area","~primitivo","Dark, earthy southern red"],["Montefalco Sagrantino","area","red blend","Big, tannic Umbrian red"]],"Spain":[["Priorat","area","grenache","Next door to Montsant, deeper Garnacha"],["Bierzo (Mencía)","area","~pinot noir","Fresh, Pinot-like Mencía"],["Calatayud Garnacha","area","grenache","Ripe old-vine Garnacha"],["Jumilla Monastrell","area","~zinfandel","Bold, ripe Monastrell"],["Ribera del Duero Reserva","style","tempranillo","More oak and structure"],["Campo de Borja","area","grenache","Juicy, value Garnacha"]],"Germany":[["Saar Riesling","area","riesling","Steely, high-acid Mosel neighbor"],["Ruwer Riesling","area","riesling","Delicate, floral Kabinett"],["Pfalz Spätburgunder","area","pinot noir","German Pinot, riper style"],["Dönnhoff (Nahe)","producer","riesling","Benchmark Nahe Riesling"],["J.J. Prüm","producer","riesling","Classic Mosel Kabinett"],["Franken Silvaner","grape","~riesling","Dry, earthy white"]],"Argentina":[["Uco Valley","area","malbec","Fresher, high-altitude Malbec"],["Salta (Cafayate)","area","malbec","Very high-altitude, intense"],["Patagonia Pinot Noir","area","pinot noir","Cool, southern Pinot"],["Bonarda","grape","~barbera","Juicy, Barbera-like red"],["Catena Zapata","producer","malbec","Benchmark Malbec"],["Cabernet Franc (Mendoza)","grape","cabernet franc","Rising Argentine Cab Franc"]],"New Zealand":[["Central Otago Pinot (Bannockburn)","area","pinot noir","Your best NZ area"],["Martinborough","area","pinot noir","Savory, structured Pinot"],["Hawke's Bay Syrah","area","syrah","Peppery, cool-climate Syrah"],["Waipara Riesling","area","riesling","Off-dry, aromatic Riesling"],["Felton Road","producer","pinot noir","Benchmark Central Otago"]],"Chile":[["Maule old-vine Carignan","area","~grenache","Old bush-vine reds"],["Itata Cinsault","area","~gamay","Light, juicy, Beaujolais-like"],["Aconcagua Syrah","area","syrah","Coastal, peppery Syrah"],["Apalta","area","red blend","Rich Colchagua blends"]],"Portugal":[["Douro reds","area","red blend","More from a region you rate well"],["Dão","area","red blend","Fresher, elegant Touriga"],["Bairrada (Baga)","area","~nebbiolo","Firm, Nebbiolo-like Baga"],["Alentejo","area","red blend","Ripe, plush blends"]],"Australia":[["Clare Valley Riesling","area","riesling","Dry, limey Riesling"],["Eden Valley Riesling","area","riesling","Floral, high-acid Riesling"],["Yarra Valley Pinot","area","pinot noir","Cool-climate Pinot"],["Margaret River Cabernet","area","cabernet sauvignon","Bordeaux-like Cab"],["Grenache (McLaren Vale)","grape","grenache","Lighter than Barossa Shiraz"]],"Austria":[["Blaufränkisch (Burgenland)","grape","~syrah","Juicy, peppery red"],["Zweigelt","grape","~gamay","Light, cherry-fruited red"],["Kamptal Riesling","area","riesling","Dry, powerful Riesling"],["St. Laurent","grape","~pinot noir","Pinot-like Austrian red"]],"Israel":[["Golan Heights","area","cabernet sauvignon","Higher-altitude Cab and blends"],["Judean Hills","area","red blend","Mediterranean blends"]],"California":[["Paso Robles Willow Creek","area","zinfandel","Bold Zin and Rhône reds"],["Santa Rita Hills","area","pinot noir","Structured cool-climate Pinot"],["Rockpile","area","zinfandel","Mountain Zinfandel"],["Contra Costa old-vine Zin","area","zinfandel","Century-old vines"],["Ridge Lytton Springs","producer","zinfandel","Benchmark Zin blend"],["Anderson Valley Pinot","area","pinot noir","Cooler, brighter Pinot"]],"Oregon":[["Eola-Amity Hills","area","pinot noir","Brighter, firmer Pinot"],["Dundee Hills","area","pinot noir","Red-fruited, silky Pinot"],["Ribbon Ridge","area","pinot noir","Small, darker-fruited AVA"],["Southern Oregon Syrah","area","syrah","Warmer, Rhône-style reds"]],"Washington":[["Walla Walla Syrah","area","syrah","Savory, peppery Syrah"],["Red Mountain Cabernet","area","cabernet sauvignon","Dense, tannic Cab"],["Horse Heaven Hills","area","cabernet sauvignon","Ripe, plush Cab"],["Rocks District","area","syrah","Funky, savory Syrah"]],"Bordeaux":[["Pomerol","area","merlot","Plush, Merlot-led"],["Saint-Estèphe","area","cabernet sauvignon","Firm, structured Left Bank"],["Saint-Julien","area","cabernet sauvignon","Balanced classic Left Bank"],["Castillon","area","merlot","Value Right Bank"],["Fronsac","area","merlot","Firm, value Right Bank"]],"Burgundy":[["Morgon","area","gamay","Deeper cru Beaujolais"],["Moulin-à-Vent","area","gamay","Structured cru Beaujolais"],["Marsannay","area","pinot noir","Value red Burgundy"],["Savigny-lès-Beaune","area","pinot noir","Bright, affordable Pinot"],["Givry","area","pinot noir","Côte Chalonnaise value"]],"Rhône":[["Saint-Joseph","area","syrah","Savory Northern Syrah"],["Cornas","area","syrah","Dark, powerful Syrah"],["Côte-Rôtie","area","syrah","Floral, elegant Syrah"],["Rasteau","area","grenache","Ripe Grenache blends"],["Cairanne","area","grenache","Juicy Southern blend"]],"Loire":[["Saumur-Champigny","area","cabernet franc","Juicy Cab Franc"],["Bourgueil","area","cabernet franc","Firmer Cab Franc"],["Anjou Rouge","area","cabernet franc","Easy, fruity reds"]],"Languedoc-Roussillon":[["Pic Saint-Loup","area","syrah","Fresher, Syrah-led"],["Faugères","area","syrah","Schist, savory blends"],["Côtes du Roussillon Villages","area","grenache","Ripe Grenache blends"],["Terrasses du Larzac","area","syrah","Cool, elegant blends"]],"South West France":[["Madiran","area","red blend","Big, tannic Tannat"],["Marcillac","area","~gamay","Light, peppery red"],["Irouléguy","area","red blend","Basque Tannat blends"]],"Champagne":[["Blanc de Noirs","style","pinot noir","Fuller Pinot-based bubbles"],["Grower Champagne","style","pinot noir","Small-estate style"]],"Piedmont":[["Barbera d'Asti Superiore / Nizza","area","barbera","You rate Barbera highly"],["Ruchè di Castagnole","grape","~gamay","Floral, spicy red"],["Freisa","grape","~nebbiolo","Lighter Nebbiolo cousin"],["Roero","area","nebbiolo","Softer Nebbiolo"],["Pelaverga","grape","~gamay","Light, peppery red"]],"Tuscany":[["Bolgheri","area","cabernet sauvignon","Cab-based Super Tuscans"],["Morellino di Scansano","area","sangiovese","Riper coastal Sangiovese"],["Rosso di Montalcino","area","sangiovese","Younger Brunello"],["Vino Nobile di Montepulciano","area","sangiovese","Plush Sangiovese"]],"Sicily":[["Etna Rosso","area","~pinot noir","Lifted, Pinot-like red"],["Cerasuolo di Vittoria","area","~gamay","Juicy Frappato blend"],["Frappato","grape","~gamay","Light, Beaujolais-like"],["Nero d'Avola (Noto)","grape","~syrah","Dark, ripe red"]],"Puglia":[["Primitivo di Manduria","area","primitivo","One of your top grapes"],["Gioia del Colle Primitivo","area","primitivo","Fresher Primitivo"],["Salice Salentino","area","~primitivo","Negroamaro-based red"],["Susumaniello","grape","~primitivo","Dark, rare local grape"]],"Abruzzo":[["Montepulciano d'Abruzzo Riserva","style","red blend","Richer, oaked style"],["Cerasuolo d'Abruzzo","style","rose","Dark rosé"]],"Veneto":[["Valpolicella Ripasso","style","red blend","Richer Corvina"],["Amarone","style","red blend","Big, dried-grape red"],["Valpolicella Superiore","style","red blend","Fresh Corvina"]],"Rioja":[["Rioja Gran Reserva","style","tempranillo","Long-aged, savory"],["Rioja Garnacha","grape","grenache","Lighter, fruit-forward"],["Graciano","grape","~syrah","Dark, spicy Rioja grape"],["La Rioja Alta","producer","tempranillo","Benchmark traditional"]],"Castilla y León":[["Bierzo (Mencía)","area","~pinot noir","Fresh, Pinot-like Mencía"],["Toro","area","tempranillo","Bigger, riper Tempranillo"],["Cigales","area","tempranillo","Value Tempranillo"],["Arribes","area","red blend","Rare local grapes"]],"Catalonia":[["Priorat","area","grenache","Next door to Montsant, which you like"],["Empordà","area","grenache","Coastal Garnacha blends"],["Conca de Barberà Trepat","grape","~gamay","Light, juicy red"]],"Mendoza":[["Gualtallary","area","malbec","High-altitude Malbec"],["Paraje Altamira","area","malbec","Stony, structured Malbec"],["Mendoza Cabernet Franc","grape","cabernet franc","Rising local star"],["Bonarda","grape","~barbera","Juicy, Barbera-like"]],"Mosel":[["Saar","area","riesling","Steely Mosel neighbor"],["Ruwer","area","riesling","Delicate, floral"],["J.J. Prüm","producer","riesling","Classic Kabinett"],["Egon Müller","producer","riesling","Benchmark Saar"],["Dr. Loosen Erdener Prälat","producer","riesling","Richer Mosel Spätlese"]],"Rheingau":[["Mosel","area","riesling","Your top Riesling region"],["Nahe Dönnhoff","producer","riesling","Benchmark Nahe"],["Rheingau Spätburgunder","area","pinot noir","German Pinot"]],"Douro":[["Dão","area","red blend","Fresher Touriga"],["Douro Superior","area","red blend","Bigger Douro reds"],["Touriga Nacional (varietal)","grape","red blend","Floral, dark"],["Quinta do Crasto","producer","red blend","Benchmark Douro red"]],"Central Valley":[["Maule old-vine Carignan","area","~grenache","Old bush vines"],["Apalta","area","red blend","Rich blends"],["Carmenère","grape","~cabernet franc","Chile's signature red"]],"Marlborough":[["Central Otago Pinot","area","pinot noir","Your best NZ area"],["Marlborough Pinot Noir","grape","pinot noir","Skip the Sauv Blanc"],["Awatere Valley","area","pinot noir","Cooler Marlborough"]],"Central Otago":[["Bannockburn","area","pinot noir","Warmest sub-area"],["Gibbston","area","pinot noir","Cooler, lighter"],["Felton Road","producer","pinot noir","Benchmark"],["Martinborough","area","pinot noir","North Island Pinot"]],"South Australia":[["Clare Valley Riesling","area","riesling","Dry, limey"],["McLaren Vale Grenache","area","grenache","Lighter than Barossa Shiraz"],["Adelaide Hills Pinot","area","pinot noir","Cool-climate"],["Coonawarra Cabernet","area","cabernet sauvignon","Minty, structured Cab"]],"Lower Austria":[["Kamptal Riesling","area","riesling","Dry, powerful"],["Wachau Smaragd Riesling","style","riesling","Rich dry Riesling"],["Carnuntum Zweigelt","area","~gamay","Juicy red"]],"Galilee":[["Golan Heights","area","cabernet sauvignon","Higher-altitude reds"],["Upper Galilee Syrah","area","syrah","Mediterranean Syrah"]],"Napa Valley":[["Howell Mountain","area","cabernet sauvignon","Mountain Cab, darker and firmer"],["Spring Mountain","area","cabernet sauvignon","Mountain Cab, savory"],["Coombsville","area","cabernet sauvignon","Cooler, fresher Cab"],["Atlas Peak","area","cabernet sauvignon","High-elevation, structured"],["Corison","producer","cabernet sauvignon","Elegant, classic Napa Cab"],["Napa Zinfandel (Biale)","producer","zinfandel","Napa's top Zin house"]],"Sonoma County":[["Rockpile","area","zinfandel","Mountain Zinfandel"],["Moon Mountain","area","cabernet sauvignon","Mountain Cab"],["Fort Ross-Seaview","area","pinot noir","Extreme coastal Pinot"],["Chalk Hill","area","cabernet sauvignon","Warmer Russian River"],["Ridge Lytton Springs","producer","zinfandel","Benchmark Zin blend"]],"Central Coast":[["Paso Robles Willow Creek","area","zinfandel","Bold Zin and Rhône reds"],["Santa Rita Hills","area","pinot noir","Structured Pinot"],["Ballard Canyon Syrah","area","syrah","Savory Santa Barbara Syrah"],["Adelaida District","area","zinfandel","Limestone Paso reds"],["Saxum","producer","syrah","Iconic Paso Rhône blends"]],"Mendocino":[["Anderson Valley Pinot","area","pinot noir","Cool, bright Pinot"],["Redwood Valley Zin","area","zinfandel","Old-vine Zin"],["Mendocino Ridge","area","zinfandel","High-elevation Zin"],["Carignan (Mendocino)","grape","~zinfandel","Old-vine Carignan"]],"Lake County":[["Red Hills Cabernet","area","cabernet sauvignon","Volcanic, value Cab"],["High Valley","area","cabernet sauvignon","Cooler mountain Cab"],["Big Valley Sauvignon","area","cabernet sauvignon","Lake County value"]],"Sierra Foothills":[["Amador old-vine Zin","area","zinfandel","Ripe, old-vine Zin"],["Fiddletown","area","zinfandel","Historic Zin vines"],["El Dorado Syrah","area","syrah","Mountain Syrah"],["Barbera (Amador)","grape","barbera","California Barbera"]],"Lodi":[["Mokelumne River old-vine Zin","area","zinfandel","Century-old vines"],["Lodi Cinsault (Bechthold)","grape","~gamay","Light, juicy old vine"],["Lodi Tempranillo","grape","tempranillo","Spanish grape, CA style"],["Turley Lodi","producer","zinfandel","Old-vine specialist"]],"North Coast":[["Rockpile","area","zinfandel","Mountain Zinfandel"],["Russian River Pinot","area","pinot noir","Classic Sonoma Pinot"],["Howell Mountain","area","cabernet sauvignon","Mountain Napa Cab"]],"Willamette Valley":[["Eola-Amity Hills","area","pinot noir","Brighter, firmer Pinot"],["Dundee Hills","area","pinot noir","Silky, red-fruited"],["Ribbon Ridge","area","pinot noir","Darker-fruited"],["Chehalem Mountains","area","pinot noir","Varied soils, structured"]],"Columbia Valley":[["Walla Walla Syrah","area","syrah","Savory Syrah"],["Red Mountain","area","cabernet sauvignon","Dense, tannic Cab"],["Horse Heaven Hills","area","cabernet sauvignon","Ripe, plush Cab"]],"Médoc":[["Saint-Estèphe","area","cabernet sauvignon","Firm, structured"],["Saint-Julien","area","cabernet sauvignon","Balanced classic"],["Moulis","area","cabernet sauvignon","Value Left Bank"],["Listrac","area","cabernet sauvignon","Firm value Left Bank"]],"Beaujolais":[["Morgon","area","gamay","Deeper, age-worthy"],["Moulin-à-Vent","area","gamay","Structured, darker"],["Chénas","area","gamay","Small, firm cru"],["Juliénas","area","gamay","Juicy, spicy cru"]],"Cabernet Sauvignon":[["Howell Mountain","area","cabernet sauvignon","Mountain Napa Cab"],["Coonawarra","area","cabernet sauvignon","Minty, structured"],["Margaret River","area","cabernet sauvignon","Bordeaux-like Cab"],["Bolgheri","area","cabernet sauvignon","Tuscan Cab blends"],["Red Mountain","area","cabernet sauvignon","Dense Washington Cab"]],"Pinot Noir":[["Santa Rita Hills","area","pinot noir","Structured Calif. Pinot"],["Eola-Amity Hills","area","pinot noir","Brighter Oregon Pinot"],["Etna Rosso","area","~pinot noir","Pinot-like volcanic red"],["Marsannay","area","pinot noir","Value red Burgundy"],["Central Otago","area","pinot noir","Ripe, spicy NZ Pinot"]],"Riesling":[["Saar","area","riesling","Steely Mosel neighbor"],["Clare Valley","area","riesling","Dry, limey Australian"],["Alsace","area","riesling","Dry, aromatic"],["Finger Lakes","area","riesling","Racy U.S. Riesling"],["Kamptal","area","riesling","Dry Austrian"]],"Zinfandel":[["Primitivo di Manduria","area","~primitivo","Zin's Italian twin"],["Rockpile","area","zinfandel","Mountain Zin"],["Paso Robles Willow Creek","area","zinfandel","Bold, ripe Zin"],["Ridge Vineyards","producer","zinfandel","Benchmark Zin blends"],["Amador old-vine Zin","area","zinfandel","Ripe, old vines"]],"Malbec":[["Cahors","area","malbec","Old-world, firmer Malbec"],["Uco Valley","area","malbec","Fresher high-altitude"],["Salta","area","malbec","Very high altitude, intense"],["Paraje Altamira","area","malbec","Stony, structured"]],"Syrah":[["Saint-Joseph","area","syrah","Savory Northern Rhône"],["Cornas","area","syrah","Dark, powerful"],["Walla Walla","area","syrah","Savory Washington Syrah"],["Ballard Canyon","area","syrah","Santa Barbara Syrah"],["Hawke's Bay","area","syrah","Peppery NZ Syrah"]],"Merlot":[["Pomerol","area","merlot","Benchmark plush Merlot"],["Washington Merlot","area","merlot","Structured, darker"],["Saint-Émilion Grand Cru Classé","area","merlot","Classic Right Bank"]],"Chardonnay":[["Chablis Premier Cru","area","chardonnay","Lean, unoaked Chardonnay"],["Mâcon","area","chardonnay","Fresh, light Chardonnay"],["Jura Chardonnay","area","chardonnay","Savory, unusual"]],"Sauvignon Blanc":[["Sancerre","area","sauvignon blanc","Mineral, less grassy"],["White Bordeaux","style","sauvignon blanc","Rounder blend with Sémillon"]],"Tempranillo":[["Toro","area","tempranillo","Bigger, riper"],["Rioja Gran Reserva","style","tempranillo","Long-aged, savory"],["Ribera del Duero Reserva","style","tempranillo","More structure"]],"Sangiovese":[["Rosso di Montalcino","area","sangiovese","Younger Brunello"],["Morellino di Scansano","area","sangiovese","Riper coastal"],["Vino Nobile di Montepulciano","area","sangiovese","Plush Sangiovese"]],"Nebbiolo":[["Roero","area","nebbiolo","Softer Nebbiolo"],["Langhe Nebbiolo","style","nebbiolo","Younger, fresher"],["Valtellina","area","nebbiolo","Alpine, lighter"],["Gattinara","area","nebbiolo","Northern Piedmont"]],"Grenache":[["Priorat","area","grenache","Deep Spanish Garnacha"],["Calatayud","area","grenache","Old-vine Garnacha"],["McLaren Vale Grenache","area","grenache","Juicy Australian"],["Rasteau","area","grenache","Southern Rhône"]],"Gamay":[["Morgon","area","gamay","Deeper cru Beaujolais"],["Moulin-à-Vent","area","gamay","Structured cru"],["Zweigelt","grape","~gamay","Austrian cousin in style"],["Frappato","grape","~gamay","Light Sicilian red"]],"Barbera":[["Barbera d'Asti Superiore / Nizza","area","barbera","Top Barbera"],["Barbera d'Alba","area","barbera","Riper Barbera"],["Bonarda (Argentina)","grape","~barbera","Juicy, similar style"]],"Primitivo":[["Primitivo di Manduria","area","primitivo","The classic"],["Gioia del Colle","area","primitivo","Fresher Primitivo"],["Rockpile Zinfandel","area","~zinfandel","Same grape, California"],["Negroamaro","grape","~primitivo","Puglia's other red"]],"Cabernet Franc":[["Saumur-Champigny","area","cabernet franc","Juicy Loire Cab Franc"],["Bourgueil","area","cabernet franc","Firmer Loire"],["Mendoza Cabernet Franc","grape","cabernet franc","Riper Argentine"]],"Bordeaux Blend":[["Pomerol","area","merlot","Plush Right Bank"],["Saint-Estèphe","area","cabernet sauvignon","Firm Left Bank"],["Bolgheri","area","cabernet sauvignon","Tuscan take"]],"Rhône Blend":[["Rasteau","area","grenache","Ripe Southern Rhône"],["Paso Robles Rhône blends","area","syrah","California GSM"],["Priorat","area","grenache","Spanish Garnacha blends"]],"Red Blend":[["Douro reds","area","red blend","A region you rate well"],["Priorat","area","grenache","Deep Garnacha blends"],["Paso Robles blends","area","zinfandel","Bold California blends"]]};
var TGN={shiraz:'syrah',garnacha:'grenache','rhône blend':'grenache','bordeaux blend':'cabernet sauvignon','rosé':'rose'};
function tgNorm(g){g=String(g||'').toLowerCase();return TGN[g]||g}
function tryCur(){var F=TP.f.filter(function(f){return !f.other}),pl=null,gr=null,lf=TP.f[TP.f.length-1];
  F.forEach(function(f){if(f.d==='grape')gr=f.k;else if(f.d!=='type')pl=f.k});
  var L=null;if(lf&&lf.other){L=[];(lf.keys||[]).forEach(function(k){(TRYDB[k]||[]).forEach(function(x){L.push(x.concat([k]))})});if(L.length<2)return null}
  else if(pl&&TRYDB[pl]){L=TRYDB[pl];if(gr){var g=tgNorm(gr);L=L.filter(function(x){return x[2].replace('~','')===g});if(L.length<2)L=null}}
  else if(!pl&&gr&&TRYDB[gr])L=TRYDB[gr];
  if(!L)return null;
  var gav={};CACHE.forEach(function(e){if(e.your_rating==null)return;var g=tgNorm(tGrape(e));(gav[g]=gav[g]||[]).push(e.your_rating)});
  var txt=CACHE.map(function(e){return norm((e.region||'')+' '+(e.winery||'')+' '+(e.wine_name||''))});
  var out=L.map(function(x){var key=norm(x[0].split(' (')[0].split(' / ')[0]),had=0;if(key.length>3)txt.forEach(function(t){if(t.indexOf(key)>=0)had++});
    var rel=x[2].charAt(0)==='~',tg=x[2].replace('~',''),a=(tg==='red blend'||tg==='rose')?null:gav[tg],avg=a&&a.length>=3?a.reduce(function(s,v){return s+v},0)/a.length:null;if(avg!=null&&a.length>=10&&avg<3)return null;
    var why=(x[4]?x[4]+' · ':'')+x[3]+(avg!=null?(rel?' · similar to '+capW(tg)+', which you rate '+avg.toFixed(1):' · you rate '+capW(tg)+' '+avg.toFixed(1)):'')+(had?' · you’ve had '+had:'');
    return {name:x[0],why:why,avg:avg==null?3:avg,had:had,o:x[4]||''}}).filter(Boolean);if(!out.length)return [];
  out.sort(function(a,b){return (a.had?1:0)-(b.had?1:0)||b.avg-a.avg});
  if(lf&&lf.other){var seen={},r=[];out.forEach(function(x){if(r.length<4&&!seen[x.o]){seen[x.o]=1;r.push(x)}});return r}
  return out.slice(0,4)}
function tryHtml(items){return items.map(function(x){return '<div class="tni"><b>'+esc(x.name)+'</b><span>'+esc(x.why)+'</span></div>'}).join('')}
function tryKey(){return 'try2|'+TP.f.map(function(f){return f.d+':'+(f.other?'other':f.k)}).join('|')}
function loadTry(set){var key=tryKey(),c=lsGet(key,null),el=document.getElementById('trynext');
  var rs=set.filter(function(e){return e.your_rating!=null}),av=tAvg(set);if(rs.length>=10&&av<3){if(el)el.innerHTML='<div class="tni"><b>Don’t try any further here</b><span>You average '+av.toFixed(1)+' across '+rs.length+' rated wines in this group, so more of it likely won’t score 3.0 or better.</span></div>';return}
  var cur=tryCur();if(cur&&!cur.length){if(el)el.innerHTML='<div class="tni"><b>Don’t try any further here</b><span>The usual next steps here are grapes you rate under 3.0.</span></div>';return}if(cur&&cur.length){if(el)el.innerHTML=tryHtml(cur);return}
  if(c&&Date.now()-c.t<14*864e5){if(el)el.innerHTML=tryHtml(c.items);return}
  fetch('/trynext',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({ctx:tryCtx(set)})}).then(function(r){return r.json()}).then(function(j){
    var e2=document.getElementById('trynext');if(!e2||e2.getAttribute('data-k')!==key)return;
    if(!j.items||!j.items.length){e2.innerHTML='<div class="su">No suggestions right now.</div>';return}
    lsSet(key,{t:Date.now(),items:j.items});e2.innerHTML=tryHtml(j.items)}).catch(function(){var e2=document.getElementById('trynext');if(e2)e2.innerHTML='<div class="su">Couldn’t load suggestions.</div>'})}
function gOf(t){t=' '+norm(t)+' ';for(var i=0;i<GRAPES.length;i++)if(t.indexOf(' '+GRAPES[i]+' ')>=0)return GRAPES[i];return null}
function similar(id,variety){var ex=norm(id.winery)+'|'+norm(id.wine_name),parts=String(id.region||'').split(',').map(norm).filter(Boolean),sub=parts.length>1?parts[0]:'',reg=parts[parts.length-1]||'';
  var v=variety||gOf(id.wine_name+' '+id.style),cls=v?wineClass(v,null):null,best={};
  CACHE.forEach(function(e){if(e.your_rating==null)return;var k=norm(e.winery)+'|'+norm(e.wine_name);if(k===ex)return;
    var er=norm(e.region)+' '+norm(e.regional_wine_style),eg=gOf(e.wine_name+' '+(e.regional_wine_style||'')),sc=0,why=[];
    if(v&&eg===v){sc+=3;why.push('same grape')}else if(cls&&eg&&wineClass(eg,null)===cls){sc+=1;why.push('similar style')}
    if(sub&&er.indexOf(sub)>=0){sc+=2;why.push(parts[0]?String(id.region).split(',')[0].trim():'')}else if(reg&&er.indexOf(reg)>=0){sc+=1.5;why.push(String(id.region).split(',').pop().trim())}
    if(norm(e.winery)===norm(id.winery)){sc+=1;why.push('same producer')}
    if(sc<2.5)return;
    if(!best[k]||best[k].sc<sc)best[k]={e:e,sc:sc,why:why.join(' · ')}});
  var out=Object.keys(best).map(function(k){return best[k]});out.sort(function(a,b){return b.sc-a.sc});return out.slice(0,3)}
function occColor(s){return s>=4?'#4ade80':s===3?'#EF9F27':s===2?'#D85A30':'#ef4444'}
function box(label,val,src){return val==null?'<div class="box un"><div class="bl">'+label+'</div><div class="bv ut">Not available</div><div class="bs">No source returned data</div></div>':'<div class="box"><div class="bl">'+label+'</div><div class="bv">'+esc(val)+'</div><div class="bs">'+(String(src||'').indexOf('|')>=0?esc(src).replace('|','<br><small style="font-size:.7em">')+'</small>':esc(src||''))+'</div></div>'}
// Drink window: your own list first, then a shifted window from another vintage, then a typical window by style (fit to your list's 156 windows).
var DWT=[[/barolo|barbaresco|nebbiolo|brunello|montalcino|gran reserva|amarone/,5,15],[/reserva|riserva/,3,10],[/bordeaux|pauillac|margaux|medoc|pessac|emilion|pomerol|julien|estephe/,4,9],
 [/cabernet|cab sauv|meritage|red blend|bordeaux blend/,3,7],[/syrah|shiraz|petite sirah|mourvedre/,3,8],[/pinot noir|gamay|beaujolais|burgundy|bourgogne/,2,5],
 [/zinfandel|primitivo/,2,5],[/malbec/,2,5],[/merlot/,2,6],[/tempranillo|rioja|ribera/,2,6],[/sangiovese|chianti/,2,5],[/grenache|garnacha|rhone/,2,6],
 [/riesling/,1,5],[/chenin|vouvray/,1,6],[/chardonnay/,1,4],[/sauvignon blanc|pinot grigio|pinot gris|albarino|vinho verde|gruner/,0,2]];
function dwYears(s){var m=String(s||'').match(/(19|20)\d\d/g);if(!m)return null;var a=Number(m[0]),b=Number(m[m.length-1]);return {from:a,to:b}}
function drinkWindow(id,p){var v=id.vintage?Number(id.vintage):null,Y=new Date().getFullYear();
  var key=norm(id.winery)+'|'+norm(id.wine_name),same=CACHE.filter(function(e){return norm(e.winery)+'|'+norm(e.wine_name)===key&&e.drinking_window&&e.vintage});
  var w=null,src='';
  if(v){var ex=same.filter(function(e){return Number(e.vintage)===v})[0];if(ex&&dwYears(ex.drinking_window)){w=dwYears(ex.drinking_window);src='From your list'}}
  if(!w&&v&&same.length){var e=same.slice().sort(function(a,b){return Math.abs(a.vintage-v)-Math.abs(b.vintage-v)})[0],d=dwYears(e.drinking_window);
    if(d){w={from:d.from-e.vintage+v,to:d.to-e.vintage+v};src='Based on your '+e.vintage+' window'}}
  if(!w&&v){var cat=p.cat,t=norm([id.wine_name,id.style,p.variety,id.grapeHint,id.region].join(' ')),o=null;
    if(cat==='Sparkling')o=/champagne/.test(t)?[3,10]:[0,3];else if(cat==='Rosé Wine')o=[0,1];else if(cat==='Dessert Wine')o=[1,6];else if(cat==='Fortified Wine')o=[2,15];
    else{for(var i=0;i<DWT.length&&!o;i++)if(DWT[i][0].test(t))o=[DWT[i][1],DWT[i][2]];if(!o)o=/white|blanc|bianco/.test(t)?[1,3]:[3,6]}
    var adj=p.vadj&&p.vadj.adj>0?2:p.vadj&&p.vadj.adj<0?-1:0;w={from:v+o[0],to:Math.max(v+o[0],v+o[1]+adj)};src='Typical for this style'+(adj>0?', strong year':adj<0?', weak year':'')}
  if(!w)return null;
  var st=Y<w.from?'Hold until '+w.from:Y>w.to?'Drink now - past its window':'Drink now';
  return {text:w.from===w.to?String(w.from):w.from+'–'+w.to,src:src,status:st,hold:Y<w.from,past:Y>w.to}}
function critBox(c){if(!c)return '<div class="box"><div class="bl">Expert</div><div class="bv wait">'+String.fromCharCode(8230)+'</div><div class="bs">&nbsp;</div></div>';if(c.loading)return '<div class="box"><div class="bl">Expert</div><div class="srch"><span class="dot"></span>Searching critics\u2026</div><div class="bs">'+(c.secs?c.secs+'s so far \u00b7 ':'')+'usually 1\u20135 min</div></div>';
  if(c.avg)return '<div class="box exb" onclick="critToggle()"><div class="bl">Expert ▾</div><div class="bv">'+c.avg+'</div><div class="bs">'+esc(c.src)+'</div></div>';return '<div class="box un"><div class="bl">Expert</div><div class="bv ut">\u2014</div><div class="bs">'+esc(c.none||'')+'</div></div>'}
function notesSec(P){var d=P.notes;if(!d&&!P.notesDone)return '<div class="sec"><div class="st">Tasting Notes</div><div class="tags" style="min-height:0"><span class="tag sk">…</span><span class="tag sk">…</span><span class="tag sk">…</span></div></div>';
  if(!d||!d.k||!d.k.length)return '';var n=vtTot(d),s=d.s&&d.s[4]>=10?d.s:null,a=[],w=[],J=function(L){return L.length>1?L.slice(0,-1).join(', ')+' and '+L[L.length-1]:L[0]||''},line='';
  if(s){if(s[1]!=null)a.push(s[1]<2.5?'light-bodied':s[1]<3.6?'medium-bodied':'bold');if(s[3]!=null)a.push(s[3]<2.3?'dry':s[3]<3.2?'off-dry':'sweet');if(s[2]!=null)w.push(s[2]<2.3?'smooth tannins':s[2]<3.4?'medium tannins':'firm tannins');if(s[0]!=null)w.push(s[0]<2.8?'soft acidity':s[0]<3.6?'balanced acidity':'bright acidity');
    if(a.length)line=' They call it '+J(a)+(w.length?', with '+J(w):'')+'.';else if(w.length)line=' They note '+J(w)+'.'}
  return '<div class="sec"><div class="st">Tasting Notes</div><div class="tags" style="min-height:0">'+d.k.slice(0,8).map(function(k){return '<span class="tag">'+esc(k[0])+'</span>'}).join('')+'</div><div class="pn">What Vivino drinkers mention most ('+n.toLocaleString()+' mentions, all vintages).'+line+'</div></div>'}
function fullCard(id,p){var P=S.p2||{},V=P.viv,W=P.write,h='',dw=drinkWindow(id,p);
  h+='<div class="summary">'+(W&&W.summary?esc(W.summary):P.done?'':'<span class="wait">Pulling ratings and pairings\u2026</span>')+'</div>';
  var comm=null,csrc='';if(V&&V.found){comm=Math.round(V.avg*20);csrc=(V.count||0).toLocaleString()+' ratings|via Vivino'}
  else if(P.savedComm){comm=Math.round(P.savedComm*20);csrc='Saved rating|via Vivino'}
  h+='<div class="sec"><div class="st">Ratings</div><div class="row">'+(P.vivDone||comm!=null?box('Community rating',comm,csrc):'<div class="box"><div class="bl">Community rating</div><div class="bv wait">\u2026</div><div class="bs">&nbsp;</div></div>')+critBox(P.crit)+'</div>'+critDetail(P)+'</div>';
  h+=notesSec(P);
  h+='<div class="sec"><div class="st">Drink Window</div><div class="row">'+(dw?box('When',dw.text,dw.src):box('When',null))+(P.rules?box('Decant',P.rules.decant,P.rules.aerator):'<div class="box"><div class="bl">Decant</div><div class="bv wait">\u2026</div><div class="bs">&nbsp;</div></div>')+'</div>';
  if(dw)h+='<div class="dws" style="color:'+(dw.hold?'#facc15':dw.past?'#ef4444':'#4ade80')+'">'+esc(dw.status)+'</div>';h+='</div>';
  var R=P.rules;h+='<div class="sec"><div class="st">Generalized Food Pairings</div><div class="tags">'+(R?R.pairings.map(function(x){return '<span class="tag">'+esc(x)+'</span>'}).join(''):'<span class="tag sk">\u2026</span><span class="tag sk">\u2026</span><span class="tag sk">\u2026</span>')+'</div><div class="pn">Generalized pairings based on sommelier principles, not personalized to your diet.</div></div>';
    var OK=['Restaurant dinner','Bar / wine bar','Home dinner','After-dinner / gaming','Celebration / BBQ'];h+='<div class="sec"><div class="st">Occasion Fit</div><div class="ol">'+(R?OK.map(function(k,i){return {k:k,i:i,o:R.occasions[k]}}).sort(function(a,b){return b.o.score-a.o.score||a.i-b.i}).map(function(x){return '<div class="orow"><span class="os" style="color:'+occColor(x.o.score)+'">'+x.o.score+'</span><span class="ot"><b>'+x.k+'</b>'+esc(x.o.reason)+'</span></div>'}).join(''):OK.map(function(){return '<div class="orow sk"><span class="os">\u00b7</span><span class="ot"><b>\u2026</b>&nbsp;</span></div>'}).join(''))+'</div></div>';
  var sim=similar(id,p.variety&&GRAPES.indexOf(p.variety)>=0?p.variety:null);
  h+='<div class="sec"><div class="st">Similar Wines You’ve Tried</div>'+(sim.length?sim.map(function(x){var e=x.e,nm=norm(e.wine_name).indexOf(norm(e.winery))===0?e.wine_name:e.winery+' '+e.wine_name;return '<div class="si"><span>'+esc(nm)+(e.vintage?' '+e.vintage:'')+'</span><span class="sr" style="color:'+scoreColor(e.your_rating)+'">'+e.your_rating.toFixed(1)+'</span></div>'}).join(''):'<div class="su">No close matches in your list yet</div>')+'</div>';
  h+=tnSec(id,W,P);if(false)h+='<div class="sec"><div class="st">Example Tasting Note</div><div class="tn">'+(W&&W.tasting_note?esc(W.tasting_note):'<span class="wait">Writing\u2026</span>')+'</div></div>';
  return h}
function critics(id,P,draw){if(!id.vintage||!id.winery){P.crit={none:'Needs a producer and vintage'};return}
  var ck='crit|'+P.key,c=null;try{c=JSON.parse(localStorage.getItem(ck)||'null')}catch(e){}
  if(c&&c.v&&Date.now()-c.t<30*864e5){P.crit=c.v;if(c.v.avg)logCrit(P.key,c.v.avg);return}
  function save(o){try{localStorage.setItem(ck,JSON.stringify(o))}catch(e){}}
  function done(v){P.crit=v;save({t:Date.now(),v:v});critPush(ck,v);if(v.avg)logCrit(P.key,v.avg);draw()}
  var t0=c&&c.run&&Date.now()-c.t<20*60000?c.t:Date.now();P.crit={loading:true,secs:Math.round((Date.now()-t0)/1000)};
  function poll(run,wait){setTimeout(function(){if(!S||S.p2!==P)return;fetch('/critics?run='+run,{method:'POST'}).then(function(r){return r.json()}).then(function(x){
      if(x.status==='running'){if(Date.now()-t0<9*60000){P.crit={loading:true,secs:Math.round((Date.now()-t0)/1000)};draw();poll(run,6000)}else{P.crit={none:'Still searching, reopen this wine later'};draw()}return}
      if(x.status==='failed'||x.error){try{localStorage.removeItem(ck)}catch(e){}P.crit={none:'Critic lookup failed'};draw();return}
      if(!x.found||!x.critics||!x.critics.length||Number(x.vintage)!==Number(id.vintage)||sim(x.name||'',id.winery+' '+id.wine_name)<0.4){done({none:'No critic scores found'});return}
      var avg=Math.round(x.critics.reduce(function(a,b){return a+b.s},0)/x.critics.length);
      done({avg:avg,list:x.critics,url:x.url||'',src:x.critics.map(function(c){return c.a.replace('Wine Spectator','WS').replace('Wine Advocate','WA').replace('James Suckling','JS').replace('Wine Enthusiast','WE')+' '+c.s}).join(' / ')})
    }).catch(function(){if(Date.now()-t0<9*60000)poll(run,6000)})},wait)}
  if(c&&c.run&&Date.now()-c.t<20*60000){poll(c.run,0);return}
  fetch('/critics?name='+encodeURIComponent((id.winery+' '+id.wine_name+' '+id.vintage).trim()),{method:'POST'}).then(function(r){return r.json()}).then(function(j){
    if(j.error==='no_token'){P.crit={none:'Critic lookup not set up'};draw();return}
    if(!j.run){P.crit={none:'Critic lookup failed'};draw();return}
    save({t:t0,run:j.run});poll(j.run,6000)
  }).catch(function(){P.crit={none:'Critic lookup failed'};draw()})}
function pass2(id,p){var key=norm(id.winery)+'|'+norm(id.wine_name)+'|'+(id.vintage||'');photoLink(id,key);if(S.p2&&S.p2.key===key)return;
  var P=S.p2={key:key};var e=CACHE.find(function(z){return norm(z.winery)+'|'+norm(z.wine_name)===norm(id.winery)+'|'+norm(id.wine_name)&&z.wine_url});
  var same=CACHE.find(function(z){return norm(z.winery)+'|'+norm(z.wine_name)===norm(id.winery)+'|'+norm(id.wine_name)&&id.vintage&&Number(z.vintage)===Number(id.vintage)&&z.community_rating});
  if(same)P.savedComm=same.community_rating;
  function draw(){if(!S||S.p2!==P)return;var el=document.getElementById('full');if(el)setFull(el,fullCard(id,p));var oe=document.getElementById('opsb');if(oe)oe.innerHTML=opsHtml(id,p);logPred(id,p)}
  var vq=e?'url='+encodeURIComponent(e.wine_url):'q='+encodeURIComponent((id.winery+' '+id.wine_name).trim());
  var vp=fetch('/vivino?'+vq+(id.vintage?'&year='+id.vintage:'')).then(function(r){return r.json()}).catch(function(){return {found:false}}).then(function(v){
    if(v&&v.found&&!e){var ok=sim(v.name||'',id.winery+' '+id.wine_name)>=0.5;if(!ok)v={found:false,rejected:v.name}}P.viv=v;P.vivDone=true;
    var nu=(e&&e.wine_url)||(v&&v.found&&v.url),nd=nu&&tasteOf({wine_url:nu});if(nd){P.notes=nd;P.notesDone=true;draw()}else if(!nu){P.notesDone=true;draw()}else fetch('/api/taste?url='+encodeURIComponent(nu),{method:'POST'}).then(function(r){return r.json()}).then(function(j){if(j&&j.wid&&j.t){VT.t[j.wid]=j.t;VTP=null;P.notes=j.t}P.notesDone=true;draw()}).catch(function(){P.notesDone=true;draw()});
    P.rules=rulesFor(id,p,v);draw();return v});
  critics(id,P,draw);
  Promise.race([vp,new Promise(function(r){setTimeout(function(){r(null)},4000)})]).then(function(v){if(!P.rules){P.rules=rulesFor(id,p,v);draw()}var body={winery:id.winery,wine_name:id.wine_name,vintage:id.vintage,region:id.region,variety:p.variety,score:p.score.toFixed(1)};
    if(v&&v.found){if(v.tannin!=null){body.tannin=v.tannin;body.body=v.body}if(v.foods&&v.foods.length)body.foods=v.foods.join(', ');if(v.grapes&&v.grapes.length)body.grapes=v.grapes.join(', ')}
    return fetch('/write',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}).then(function(r){return r.json()})})
  .then(function(w){if(w&&!w.error)P.write=w;else P.writeErr=true;P.done=true;draw()}).catch(function(){P.writeErr=true;P.done=true;draw()})}
function setV(y){y=Number(y);if(y>1900&&y<2100){S.vintage=y;render()}}
function setP(i){S.pick=i;S.userPicked=true;render()}
var LIMO=false;
function myRates(){return lsGet('myrate',[])}
function toggleRate(){var f=document.getElementById('ratef');if(f)f.style.display=f.style.display==='none'?'block':'none'}
function applyMyRates(){if(!CACHE)return;CACHE=CACHE.filter(function(e){return !e._local});
  CACHE.forEach(function(e){if('_orig' in e){e.your_rating=e._orig;delete e._orig}});
  myRates().forEach(function(r){var m=CACHE.filter(function(e){return norm(e.winery)+'|'+norm(e.wine_name)+'|'+(e.vintage||'')===r.k})[0];
    if(m){m._orig=m.your_rating==null?null:m.your_rating;m.your_rating=r.rating}
    else CACHE.push({winery:r.winery,wine_name:r.wine_name,vintage:r.vintage,country:r.country,region:r.region,regional_wine_style:r.style,wine_type:r.wine_type,your_rating:r.rating,community_rating:null,your_notes:r.note,scan_date:new Date(r.at).toISOString().slice(0,10),_local:true})});
  IDX=buildIndex(CACHE)}
function fixForm(){var r=S.read,id=identity();function f(l,k,v,m){return '<label>'+l+'<input id="fx_'+k+'" value="'+esc(v==null?'':String(v))+'"'+(m?' inputmode="numeric"':'')+'></label>'}
  var h='<div class="fxh">Type what the label really says, then re-match.</div>'+f('Producer','w',id.winery&&id.winery!=='Unknown producer'?id.winery:r.winery)+f('Wine','n',id.wine_name&&id.wine_name!=='Unknown wine'?id.wine_name:r.wine_name)+f('Vintage (blank if none)','v',S.vintage,1);
  h+='<button class="fxgo" onclick="applyFix()">Re-match</button>';
  if(S.matches&&S.matches.length){h+='<div class="fxh" style="margin-top:12px">Or pick from your list:</div><div class="alt">'+S.matches.slice(0,5).map(function(m,i){return '<button class="'+(i===S.pick?'on':'')+'" onclick="setP('+i+')"><span>'+esc(m.winery)+' — '+esc(m.wine_name)+'</span><span class="s">'+m.score+'</span></button>'}).join('')+'<button class="'+(S.pick<0?'on':'')+'" onclick="setP(-1)"><span>None of these (new wine)</span><span></span></button></div>'}
  return h}
// ---- Winer database sync (D1). Phone keeps unsaved changes until the database confirms them. ----
function api(path,body){return fetch('/api/'+path+'',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body||{})}).then(function(r){return r.json()}).catch(function(){return {}})}
function rowFor(k){var m=null;(CACHE||[]).forEach(function(e){if(!e._local&&(e.wkey||norm(e.winery)+'|'+norm(e.wine_name)+'|'+(e.vintage||''))===k&&(!m||(e.id||0)>(m.id||0)))m=e});return m}
function myRate(id){var k=wlKey(id),l=myRates().filter(function(r){return r.k===k})[0];if(l)return l;var e=rowFor(k);
  if(!e)return null;var orig='_orig' in e?e._orig:e.your_rating;if(orig==null||orig==='')return null;return {k:k,rating:Number(orig),note:e.your_notes||'',at:e.rated_at?Date.parse(e.rated_at):null}}
function rateForm(id,p){var m=myRate(id),v=m?m.rating:Math.max(1,Math.min(5,Math.round(p.score*10)/10));
  return (m&&m.at?'<div class="pn" style="text-align:center;margin-bottom:4px">Rated '+fmtD(m.at)+'</div>':'')+'<div class="rv"><b id="rvv">'+v.toFixed(1)+'</b> / 5</div><input type="range" id="rsl" min="1" max="5" step="0.1" value="'+v+'" oninput="document.getElementById(&quot;rvv&quot;).textContent=Number(this.value).toFixed(1)"><div class="rtk"><span>1</span><span>2</span><span>3</span><span>4</span><span>5</span></div><textarea id="rnote" placeholder="Notes (optional)">'+esc(m&&m.note||'')+'</textarea><button class="fxgo" onclick="saveRate()">'+(m?'Update rating':'Save rating')+'</button>'+(m?'<button class="fix" style="margin-top:8px" onclick="rmRate()">Remove my rating</button>':'')+'<div class="pn" style="margin-top:8px">Saved to your Winer wine list.</div>'}
function saveRate(){var id=identity(),k=wlKey(id),v=Number(document.getElementById('rsl').value),n=(document.getElementById('rnote').value||'').trim(),L=myRates().filter(function(r){return r.k!==k});
  var c=wineCat(id),g=findGrape([id.grapeHint||'',id.wine_name||'',id.style||'']),W=['riesling','chardonnay','sauvignon blanc','pinot grigio','pinot gris','viognier','chenin blanc','gewurztraminer','albarino','gruner veltliner','moscato'];
  L.unshift({k:k,winery:id.winery,wine_name:id.wine_name,vintage:id.vintage||null,region:id.region||'',country:id.country||'',style:id.style||'',wine_type:c||(g&&W.indexOf(g)>=0?'White Wine':'Red Wine'),rating:v,note:n,noteSet:true,at:Date.now()});
  lsSet('myrate',L);applyMyRates();render();syncAll()}
function rmRate(){var k=wlKey(identity());lsSet('myrate',myRates().filter(function(r){return r.k!==k}));applyMyRates();render();api('unrate',{k:k}).then(function(){reloadAll()})}
function myNote(id){var k=wlKey(id),o=tnotes()[k];if(o)return o;var e=rowFor(k);if(e&&e.your_notes)return {t:e.your_notes,at:e.rated_at?Date.parse(e.rated_at):null};var r=myRates().filter(function(x){return x.k===k})[0];return r&&r.note?{t:r.note,at:r.at}:null}
function tnSec(id,W,P){var mine=myNote(id),ex=W&&W.tasting_note;
  if(S&&S.tnOpen)return '<div class="sec"><div class="st">Your Tasting Note</div><textarea id="tnta" class="tnta" rows="5" placeholder="What did you taste? Fruit, structure, finish…">'+esc(mine?mine.t:'')+'</textarea><div class="tnb"><button class="act" onclick="tnSave()">Save</button><button class="act" onclick="tnCancel()">Cancel</button></div></div>';
  if(mine)return '<div class="sec"><div class="st">Tasting Note</div><div class="tn tnu" onclick="tnEdit()">'+esc(mine.t)+'</div><div class="pn">Your note'+(mine.at?' · '+fmtD(mine.at):'')+' · tap to edit</div></div>';
  if(ex||!P.done)return '<div class="sec"><div class="st">Example Tasting Note</div><div class="tn tnu" onclick="tnEdit()">'+(ex?esc(ex):'<span class="wait">Writing…</span>')+'</div><div class="pn">Tap to write your own</div></div>';
  return '<div class="sec"><div class="st">Tasting Note</div><button class="act" onclick="tnEdit()">＋ Add your tasting note</button></div>'}
function tnSave(){var t=document.getElementById('tnta');if(!S||!t)return;var id=identity(),v=t.value.trim(),o=tnotes(),k=wlKey(id);o[k]={t:v,at:Date.now(),winery:id.winery,wine_name:id.wine_name,vintage:id.vintage||null};try{localStorage.setItem('tnote',JSON.stringify(o))}catch(e){}S.tnOpen=false;redrawFull();syncAll()}
function cxFor(id){var X=cxGet(),k0=norm(id.winery)+'|'+norm(id.wine_name)+'|'+(id.vintage||'');if(X[k0])return {k:k0,o:X[k0]};
  var base=CELLAR0.filter(function(e){return norm(e.winery)+'|'+norm(e.wine_name)===norm(id.winery)+'|'+norm(id.wine_name)&&(!id.vintage||!e.vintage||Number(e.vintage)===Number(id.vintage))});
  if(base.length){var k=cellKey(base[0]);if(X[k])return {k:k,o:X[k]};var locs={},srcs=[];base.forEach(function(e){if(e.locs)Object.keys(e.locs).forEach(function(l){locs[l]=(locs[l]||0)+e.locs[l]});else locs['']=(locs['']||0)+Number(e.cellar_count||1);(e.srcs||[]).forEach(function(s){if(srcs.indexOf(s)<0)srcs.push(s)})});
    var en={};['winery','wine_name','vintage','country','region','regional_wine_style','wine_type','community_rating','community_ratings_count','wine_url'].forEach(function(f){en[f]=base[0][f]});return {k:k,o:{entry:en,locs:locs,srcs:srcs,rep:base.map(cellKey)}}}
  var c=wineCat(id),g=findGrape([id.grapeHint||'',id.wine_name||'',id.style||'']),W=['riesling','chardonnay','sauvignon blanc','pinot grigio','pinot gris','viognier','chenin blanc','gewurztraminer','albarino','gruner veltliner','moscato'];
  return {k:k0,o:{entry:{winery:id.winery,wine_name:id.wine_name,vintage:id.vintage||null,region:id.region||'',country:id.country||'',regional_wine_style:id.style||'',wine_type:c||(g&&W.indexOf(g)>=0?'White Wine':'Red Wine')},locs:{},rep:[]}}}
function cxSave(c,act,n,from,to,src){var X=cxGet(),lg={t:Date.now(),act:act,n:n,from:from,to:to,src:src||null};c.o.t=lg.t;c.o.log=(c.o.log||[]).concat([lg]);X[c.k]=c.o;lsSet('cellx',X);
  var L=lsGet('cellog',[]);L.push(Object.assign({s:1,winery:c.o.entry.winery,wine_name:c.o.entry.wine_name,vintage:c.o.entry.vintage||null},lg));lsSet('cellog',L);applyCellar();syncAll()}
function toggleWish(){var id=identity(),p=predict(id,CACHE),k=wlKey(id),L=wl(),i=-1;L.forEach(function(w,j){if(w.k===k)i=j});
  if(i>=0)L.splice(i,1);else L.unshift({k:k,winery:id.winery,wine_name:id.wine_name,vintage:id.vintage||null,region:id.region||'',score:p.score,prev:p.tier===1,price:S.price||null,at:Date.now()});
  lsSet('wish',L);var b=document.getElementById('wbtn');if(b)b.textContent=i>=0?'☆ Wishlist':'★ Wishlist';wishCount();api('wish',i>=0?{remove:k}:{add:L[0]})}
function rmWish(i){var L=wl(),k=L[i]&&L[i].k;L.splice(i,1);lsSet('wish',L);wishCount();showWish();if(k)api('wish',{remove:k})}
function reloadAll(){return Promise.all([fetch('/cache',{cache:'no-store'}).then(function(r){return r.json()}),fetch('/cellar',{cache:'no-store'}).then(function(r){return r.json()})]).then(function(a){
  if(Array.isArray(a[0])&&a[0].length){CACHE=a[0];applyMyRates();var s=document.getElementById('st');if(s&&IDX)s.textContent=IDX.list.length+' wines loaded'}
  if(Array.isArray(a[1])){CELLAR0=a[1];applyCellar()}
  if(S&&!S.tnOpen&&document.getElementById('full')){var y=scrollY;render();scrollTo(0,y)}}).catch(function(){})}
var SYNCING=0;
function syncAll(){if(SYNCING)return;SYNCING=1;var jobs=[];
  myRates().forEach(function(r){jobs.push(api('rate',r).then(function(x){if(x&&x.ok)lsSet('myrate',myRates().filter(function(q){return !(q.k===r.k&&q.at===r.at)}))}))});
  var T=tnotes();Object.keys(T).forEach(function(k){var o=T[k];jobs.push(api('note',Object.assign({k:k},o)).then(function(x){if(x&&x.ok){var U=tnotes();if(U[k]&&U[k].at===o.at){delete U[k];try{localStorage.setItem('tnote',JSON.stringify(U))}catch(e){}}}}))});
  var X=cxGet();Object.keys(X).forEach(function(k){var o=X[k];jobs.push(api('cellar',{k:k,entry:o.entry,locs:o.locs,srcs:o.srcs||[],rep:o.rep||[],log:o.log||[]}).then(function(x){if(x&&x.ok){var Y=cxGet();if(Y[k]&&Y[k].t===o.t){delete Y[k];lsSet('cellx',Y)}}}))});
  var CL=lsGet('cellog',[]),un=CL.filter(function(l){return !l.s});if(un.length)jobs.push(api('clog',{list:un}).then(function(x){if(x&&x.ok){var M=lsGet('cellog',[]);M.forEach(function(l){l.s=1});lsSet('cellog',M)}}));
  Promise.all(jobs).then(function(){SYNCING=0;if(jobs.length)reloadAll()},function(){SYNCING=0})}
function syncWish(){fetch('/api/wish',{cache:'no-store'}).then(function(r){return r.json()}).then(function(s){var L=s.list||[];
  if(!localStorage.getItem('wishsync')){var have={};L.forEach(function(w){have[w.k]=1});wl().forEach(function(w){if(!have[w.k])L.push(w)});api('wish',{list:L});localStorage.setItem('wishsync','1')}
  lsSet('wish',L);wishCount()}).catch(function(){})}
function pullCrit(){fetch('/api/crit',{cache:'no-store'}).then(function(r){return r.json()}).then(function(s){(s.list||[]).forEach(function(x){var ck='crit|'+x.k,c=null;try{c=JSON.parse(localStorage.getItem(ck)||'null')}catch(e){}if(x.v&&(!c||!c.v||(c.t||0)<x.t))try{localStorage.setItem(ck,JSON.stringify({t:x.t,v:x.v}))}catch(e){}})}).catch(function(){})}
function critPush(ck,v){api('crit',{k:ck.replace(/^crit\|/,''),t:Date.now(),v:v})}
function toggleFix(){var el=document.getElementById('fixf');el.style.display=el.style.display==='none'?'block':'none';if(el.style.display==='block')setTimeout(function(){var x=document.getElementById('fx_w');if(x)x.focus()},50)}
function applyFix(){var w=document.getElementById('fx_w').value.trim(),n=document.getElementById('fx_n').value.trim(),y=Number(document.getElementById('fx_v').value.trim())||null;
  if(!w&&!n)return;if(!S.raw0)S.raw0=S.read;var r={winery:w,wine_name:n,vintage:y,region:S.read.region||'',grape:S.read.grape||'',other_text:''};
  var ms=matchLabel(r,IDX),v=verdict(ms);S.read=r;S.matches=ms;S.verdict=v;S.pick=(!ms.length||v==='new'||ms[0].score<0.7||(r.wine_name&&ms[0].name_score<0.45))?-1:0;S.vintage=y&&y>1900&&y<2100?y:null;S.userPicked=false;S.p2=null;render()}
// ---- Your photos (saved to Winer) ----
var PH={};
function pullPhotos(){fetch('/api/photos',{cache:'no-store'}).then(function(r){return r.json()}).then(function(s){PH=s.map||{}}).catch(function(){})}
function photoLink(id,key){if(!S||S.fromMenu||!S.data||String(S.data).indexOf('data:image')!==0)return;var st=S;
  if(!st.photo){st.photo={k:key};api('photo',{image:st.data,k:key}).then(function(x){if(x&&x.id){st.photo.id=x.id;if(st.photo.k!==key)api('photolink',{id:x.id,k:st.photo.k});PH[st.photo.k]=x.id}});return}
  if(st.photo.k===key)return;var old=st.photo.k;st.photo.k=key;if(PH[old]===st.photo.id)delete PH[old];if(st.photo.id){api('photolink',{id:st.photo.id,k:key});PH[key]=st.photo.id}}
function listImg(id){if(!CACHE||!id)return null;var kk=norm(id.winery)+'|'+norm(id.wine_name),k=kk+'|'+(id.vintage||''),same=null,other=null,mine=null;
  if(PH[k]){LIMO=false;return '/photo?id='+PH[k]}
  Object.keys(PH).forEach(function(x){if(!mine&&x.indexOf(kk+'|')===0)mine=PH[x]});
  CACHE.forEach(function(e){if(!e.wine_image||norm(e.winery)+'|'+norm(e.wine_name)!==kk)return;if(id.vintage&&Number(e.vintage)===Number(id.vintage))same=same||e.wine_image;else other=other||e.wine_image});
  if(same){LIMO=false;return '/img?url='+encodeURIComponent(same)}
  if(mine){LIMO=true;return '/photo?id='+mine}
  LIMO=!!other;return other?'/img?url='+encodeURIComponent(other):null}
// ---- Go deeper (Claude) ----
var DEEP={};
function deepBox(id){var k=wlKey(id),d=DEEP[k];if(d===undefined){DEEP[k]=null;fetch('/api/deep?wk='+encodeURIComponent(k),{cache:'no-store'}).then(function(r){return r.json()}).then(function(x){if(x&&!x.none&&!x.error){DEEP[k]=x;deepRe(k)}}).catch(function(){})}
  return '<div id="deepbox">'+deepHtml(k)+'</div>'}
function deepRe(k){var el=document.getElementById('deepbox');if(el&&S&&wlKey(identity())===k)el.innerHTML=deepHtml(k)}
function deepHtml(k){var d=DEEP[k];if(!d)return '';
  if(d.loading)return '<div class="deep"><div class="st">Deeper look · Claude</div><div class="muted">Claude is researching this bottle… usually 30–90 seconds.</div></div>';
  if(d.error)return '<div class="deep"><div class="st">Deeper look · Claude</div><div class="muted">'+(d.error==='no_key'?'Not switched on yet: add your Anthropic API key in Cloudflare (named ANTHROPIC_API_KEY).':'Something went wrong: '+esc(d.error))+'</div></div>';
  function row(l,v){return v?'<div class="dr"><b>'+l+'</b><span>'+esc(v)+'</span></div>':''}
  var nm=[d.winery,d.wine_name,d.vintage].filter(Boolean).join(' · ');
  var h='<div class="deep"><div class="st">Deeper look · Claude</div>';
  if(d.corrected)h+='<div class="dcx">Claude thinks this is <b>'+esc(nm)+'</b><button class="mini" onclick="deepUse()">Use this wine</button></div>';
  h+='<div class="dsum">'+esc(d.summary||'')+'</div>'+row('Producer',d.producer)+row('Vintage',d.vintage_notes)+row('Tasting',d.tasting_note)+row('Critics',(d.critics||[]).map(function(c){return c.source+' '+c.score}).join(' · '))+row('Price',d.price_usd)+row('Drink',d.drinking_window)+row('Pairs with',(d.pairings||[]).join(', '))+row('For you',d.verdict);
  if(d.sources&&d.sources.length)h+='<div class="dsrc">Sources: '+d.sources.slice(0,5).map(function(s){return '<a href="'+esc(safeUrl(s.url))+'" target="_blank" rel="noopener">'+esc(String(s.title).slice(0,40))+'</a>'}).join(' · ')+'</div>';
  return h+'<div class="pn">'+(d.confidence?esc(d.confidence)+' confidence · ':'')+(d.at?fmtD(Date.parse(d.at))+' · ':'')+'<a class="wlink" onclick="goDeep(1)">Ask again</a></div></div>'}
function goDeep(force){if(!S)return;var id=identity(),k=wlKey(id),p=predict(id,CACHE);if(DEEP[k]&&DEEP[k].loading)return;
  var sim0=[];try{sim0=similar(id,p.variety&&GRAPES.indexOf(p.variety)>=0?p.variety:null).slice(0,6).map(function(x){return x.e.winery+' '+x.e.wine_name+(x.e.vintage?' '+x.e.vintage:'')+' = '+x.e.your_rating})}catch(e){}
  var ctx='Winer predicts '+p.score.toFixed(1)+' for them. Similar wines they rated: '+(sim0.join('; ')||'none')+'.';
  DEEP[k]={loading:true};deepRe(k);var el=document.getElementById('deepbox');if(el)el.scrollIntoView({behavior:'smooth',block:'center'});
  api('deep',{k:k,force:!!force,wine:{winery:id.winery,wine_name:id.wine_name,vintage:id.vintage||null,region:id.region||'',grape:(S.read&&S.read.grape)||''},image:S.data&&String(S.data).indexOf('data:image')===0?S.data:null,ctx:ctx}).then(function(x){DEEP[k]=x&&(x.winery||x.error)?x:{error:'No answer'};deepRe(k)})}
function deepUse(){var d=DEEP[wlKey(identity())];if(!d)return;var f=function(i,v){var e=document.getElementById(i);if(e)e.value=v==null?'':v};f('fx_w',d.winery);f('fx_n',d.wine_name);f('fx_v',d.vintage);applyFix();var k2=wlKey(identity());DEEP[k2]=Object.assign({},d,{corrected:false});deepRe(k2)}
// ---- Back gesture: the phone's back steps through screens, and closes popups first ----
(function(){
  var NAV=[{}],CUR=0,LASTR='home',PEND=null,RG=null,O={};
  try{history.scrollRestoration='manual'}catch(e){}
  history.replaceState({wn:0},'');
  function pops(){return document.getElementById('imov')||document.getElementById('shov')}
  function closePops(){['imov','shov'].forEach(function(id){var x=document.getElementById(id);if(x)x.remove()})}
  function snap(){var e=NAV[CUR];if(!e||e.pop)return;e.k=LASTR;e.S=S;e.MENU=MENU;e.TP=TP?{d:TP.d,f:TP.f.slice()}:null;e.WL=WL?{q:WL.q,s:WL.s,d:WL.d,y:scrollY,f:WL.f}:null;e.y=scrollY}
  function navGo(){if(NAV[CUR]&&NAV[CUR].pop){closePops();CUR--;history.replaceState({wn:CUR},'')}
    snap();NAV.length=CUR+1;CUR++;NAV[CUR]={};history.pushState({wn:CUR},'');PEND=null}
  function restore(e){PEND=null;PREV=null;var k=e&&e.k||'home';
    if(k==='card'&&e.S){MENU=e.MENU;TP=null;S=e.S;O.render()}
    else if(k==='menu'&&e.MENU){S=null;TP=null;MENU=e.MENU;O.renderMenu()}
    else if(k==='taste'&&e.TP){sideOpen();TP={d:e.TP.d,f:e.TP.f.slice()};O.renderTaste()}
    else if(k==='list'&&IDX){if(e.WL)WL={q:e.WL.q,s:e.WL.s,d:e.WL.d,y:e.WL.y,f:e.WL.f};O.showList(1)}
    else if(k==='cellar'){O.showCellar()}
    else if(k==='wish'){O.showWish()}
    else if(k==='ach'){O.showAch()}
    else{O.goHome();k='home'}
    PREV=null;LASTR=k;RG={S:S,MENU:MENU,TP:TP};var y=e&&e.y||0;setTimeout(function(){scrollTo(0,y)},0)}
  addEventListener('popstate',function(ev){var t=ev.state&&typeof ev.state.wn==='number'?ev.state.wn:0;if(t>=NAV.length)t=NAV.length-1;if(t===CUR)return;
    var from=CUR,leftPop=NAV[from]&&NAV[from].pop;if(!leftPop)snap();CUR=t;closePops();
    if(leftPop&&t===from-1)return;
    if(t===0)return restore({k:'home'});
    var j=t;while(j>0&&NAV[j].pop)j--;restore(NAV[j])});
  new MutationObserver(function(){var open=!!pops(),e=NAV[CUR];
    if(open&&!(e&&e.pop)){snap();NAV.length=CUR+1;CUR++;NAV[CUR]={pop:1};history.pushState({wn:CUR},'')}
    else if(!open&&e&&e.pop&&!e.closing){e.closing=1;history.back()}}).observe(document.body,{childList:true});
  function back(fb){if(CUR>0)history.back();else fb()}
  // Screen changes that add a step
  [['showList','list'],['showCellar','cellar'],['showWish','wish'],['showTaste','taste'],['showAch','ach'],['openItem'],['openCellar'],['openListWine'],['openScanWine'],['tPick'],['tCrumb']].forEach(function(x){
    var n=x[0],v=x[1],f=window[n];if(typeof f!=='function')return;O[n]=f;
    window[n]=function(){if(!(v&&LASTR===v))navGo();var r=f.apply(this,arguments);if(v)LASTR=v;return r}});
  // Keep track of what's on screen; drop a slow result if you've already gone back
  [['render','card'],['renderMenu','menu'],['renderTaste','taste']].forEach(function(x){var n=x[0],f=window[n];O[n]=f;
    window[n]=function(){if(PEND!=null&&PEND!==CUR){PEND=null;if(RG){S=RG.S;MENU=RG.MENU;TP=RG.TP}return}PEND=null;var r=f.apply(this,arguments);LASTR=x[1];return r}});
  O.goHome=window.goHome;window.goHome=function(){if(CUR>0)history.go(-CUR);else{O.goHome();LASTR='home'}};
  var sb=window.sideBack;window.sideBack=function(){back(function(){LASTR='home';sb()})};
  var bm=window.backToMenu;window.backToMenu=function(){back(bm)};
  window.backList=function(){back(function(){window.showList(1)})};
  window.backCellar=function(){back(function(){window.showCellar()})};
  // Snaps and typed lookups add a step right away, while the wine is being read
  function asyncNav(){navGo();LASTR='loading';PEND=CUR;RG={S:S,MENU:MENU,TP:TP}}
  ['z','m','f'].forEach(function(id){var el=document.getElementById(id);if(!el||!el.onchange)return;var f=el.onchange;
    el.onchange=function(e){var fl=e&&e.target&&e.target.files;if(fl&&fl[0]&&!(MENU&&MENU.adding))asyncNav();return f.apply(this,arguments)}});
  var tg=window.typedGo;window.typedGo=function(){var q=document.getElementById('tq');if(q&&q.value.trim())asyncNav();return tg.apply(this,arguments)};
})();
</script></body></html>
`;