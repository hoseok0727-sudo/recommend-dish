const state = {
  userPosition: null,
  restaurants: [],
  price: "all",
  category: "all",
  sort: "recommend",
};

const locateBtn = document.getElementById("locateBtn");
const applyLocationBtn = document.getElementById("applyLocationBtn");
const manualLocationInput = document.getElementById("manualLocationInput");
const presetLocationSelect = document.getElementById("presetLocationSelect");
const statusText = document.getElementById("statusText");
const priceFilter = document.getElementById("priceFilter");
const categoryFilter = document.getElementById("categoryFilter");
const sortFilter = document.getElementById("sortFilter");
const restaurantList = document.getElementById("restaurantList");
const resultCount = document.getElementById("resultCount");

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function priceLabel(priceLevel) {
  if (priceLevel === 1) return "₩";
  if (priceLevel === 2) return "₩₩";
  return "₩₩₩";
}

function formatDistance(km) {
  if (km < 1) return `${Math.round(km * 1000)}m`;
  return `${km.toFixed(1)}km`;
}

function getDistanceKm(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return 6371 * c;
}

function parseCuisine(tags) {
  const text = `${tags.cuisine || ""} ${tags.name || ""}`.toLowerCase();
  if (text.includes("korean") || text.includes("한식") || text.includes("국밥") || text.includes("김밥")) return "한식";
  if (text.includes("chinese") || text.includes("중식") || text.includes("짜장") || text.includes("짬뽕")) return "중식";
  if (text.includes("japanese") || text.includes("일식") || text.includes("스시") || text.includes("라멘")) return "일식";
  if (text.includes("italian") || text.includes("western") || text.includes("양식") || text.includes("파스타")) return "양식";
  if (text.includes("cafe") || text.includes("bakery") || text.includes("dessert") || text.includes("디저트")) return "디저트";
  return "기타";
}

function estimatePriceLevel(tags) {
  const text = `${tags.price_range || ""} ${tags.name || ""} ${tags.cuisine || ""}`.toLowerCase();
  if (/\$\$\$|omakase|fine|wine|steak|코스|오마카세|파인다이닝|와인|스테이크/.test(text)) return 3;
  if (/\$|snack|kimbap|ramen|cafe|bakery|분식|김밥|버거|카페|베이커리/.test(text)) return 1;
  return 2;
}

function updateStatus(message) {
  statusText.textContent = message;
}

function setLoading(isLoading) {
  locateBtn.disabled = isLoading;
  applyLocationBtn.disabled = isLoading;
}

async function resolveAddressToCoords(query) {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("accept-language", "ko");

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`주소 검색 실패 (${response.status})`);
  }
  const docs = await response.json();
  if (!docs.length) return null;

  const hit = docs[0];
  return {
    latitude: Number(hit.lat),
    longitude: Number(hit.lon),
    label: hit.display_name || query,
  };
}

async function fetchNearbyRestaurants(position) {
  const overpassQuery = `
[out:json][timeout:25];
(
  node(around:2000,${position.latitude},${position.longitude})["amenity"~"restaurant|fast_food|cafe"];
  way(around:2000,${position.latitude},${position.longitude})["amenity"~"restaurant|fast_food|cafe"];
);
out center 30;
`;

  const response = await fetch("https://overpass-api.de/api/interpreter", {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=UTF-8" },
    body: overpassQuery,
  });

  if (!response.ok) {
    throw new Error(`주변 업체 조회 실패 (${response.status})`);
  }
  const data = await response.json();

  return (data.elements || [])
    .map((el, idx) => {
      const tags = el.tags || {};
      const lat = el.lat ?? el.center?.lat;
      const lng = el.lon ?? el.center?.lon;
      if (!lat || !lng) return null;
      const name = tags.name || `이름 미확인 업체 ${idx + 1}`;
      const category = parseCuisine(tags);
      const amenity = tags.amenity || "restaurant";
      return {
        id: `${el.type}-${el.id}`,
        name,
        category,
        categoryDetail: `${tags.cuisine || ""} ${amenity}`.trim() || "기타",
        price: estimatePriceLevel(tags),
        distanceKm: getDistanceKm(position.latitude, position.longitude, Number(lat), Number(lng)),
        phone: tags.phone || tags["contact:phone"] || "정보 없음",
        address: tags["addr:full"] || `${tags["addr:city"] || ""} ${tags["addr:street"] || ""}`.trim() || "주소 정보 없음",
        placeUrl: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=18/${lat}/${lng}`,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, 24);
}

function getRecommendationScore(item) {
  const distanceScore = Math.max(0, 100 - item.distanceKm * 30);
  const budgetScore = item.price === 1 ? 8 : item.price === 2 ? 5 : 2;
  return distanceScore * 0.8 + budgetScore * 2;
}

function applyFiltersAndSort() {
  let items = [...state.restaurants];

  if (state.price !== "all") {
    items = items.filter((item) => item.price === Number(state.price));
  }
  if (state.category !== "all") {
    items = items.filter((item) => item.category === state.category);
  }

  items = items.map((item) => ({
    ...item,
    recommendScore: getRecommendationScore(item),
  }));

  if (state.sort === "distance") {
    items.sort((a, b) => a.distanceKm - b.distanceKm);
  } else {
    items.sort((a, b) => b.recommendScore - a.recommendScore);
  }

  return items;
}

function renderList() {
  const items = applyFiltersAndSort();
  resultCount.textContent = `${items.length}개`;

  if (!items.length) {
    restaurantList.innerHTML = `<li class="empty">조회된 업체가 없습니다. 위치 또는 필터를 변경해 보세요.</li>`;
    return;
  }

  restaurantList.innerHTML = items
    .map((item) => `
      <li>
        <div class="topline">
          <h3 class="name">${escapeHtml(item.name)}</h3>
          <span class="chip">${escapeHtml(item.category)}</span>
        </div>
        <div class="meta">
          <span>거리: ${formatDistance(item.distanceKm)}</span>
          <span>가격대(추정): ${priceLabel(item.price)}</span>
          <span>전화: ${escapeHtml(item.phone)}</span>
        </div>
        <div class="meta">
          <span>주소: ${escapeHtml(item.address)}</span>
        </div>
        <div class="meta">
          <span>분류: ${escapeHtml(item.categoryDetail)}</span>
          <a class="map-link" href="${escapeHtml(item.placeUrl)}" target="_blank" rel="noreferrer">OSM 지도 보기</a>
        </div>
      </li>
    `)
    .join("");
}

async function loadRestaurantsAt(position, sourceLabel) {
  try {
    setLoading(true);
    updateStatus(`${sourceLabel} 기준으로 실제 업체를 조회 중입니다...`);
    const items = await fetchNearbyRestaurants(position);
    state.userPosition = position;
    state.restaurants = items;
    renderList();
    updateStatus(`${sourceLabel} 주변 실제 업체 ${items.length}개를 불러왔습니다.`);
  } catch (error) {
    updateStatus(`업체 조회 실패: ${error.message}`);
  } finally {
    setLoading(false);
  }
}

async function applyManualLocation() {
  const query = manualLocationInput.value.trim();
  if (!query) {
    updateStatus("주소나 장소명을 입력해 주세요.");
    return;
  }

  try {
    setLoading(true);
    updateStatus("입력한 주소를 찾는 중입니다...");
    const parsed = await resolveAddressToCoords(query);
    if (!parsed) {
      updateStatus("입력한 주소/장소명을 찾지 못했습니다. 다른 키워드로 시도해 주세요.");
      return;
    }
    await loadRestaurantsAt({ latitude: parsed.latitude, longitude: parsed.longitude }, parsed.label);
  } catch (error) {
    updateStatus(`주소 검색 실패: ${error.message}`);
  } finally {
    setLoading(false);
  }
}

async function applyPresetLocation() {
  if (!presetLocationSelect.value) return;
  manualLocationInput.value = presetLocationSelect.value;
  await applyManualLocation();
}

function requestLocation() {
  if (!navigator.geolocation) {
    updateStatus("이 브라우저에서는 위치 기능을 지원하지 않습니다.");
    return;
  }

  updateStatus("현재 위치를 가져오는 중입니다...");
  navigator.geolocation.getCurrentPosition(
    async (position) => {
      await loadRestaurantsAt(
        { latitude: position.coords.latitude, longitude: position.coords.longitude },
        "현재 위치"
      );
    },
    () => {
      updateStatus("위치 권한이 거부되었습니다. 주소 입력으로 이용해 주세요.");
    },
    { enableHighAccuracy: true, timeout: 8000 }
  );
}

locateBtn.addEventListener("click", requestLocation);
applyLocationBtn.addEventListener("click", () => {
  applyManualLocation();
});
manualLocationInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    applyManualLocation();
  }
});
presetLocationSelect.addEventListener("change", () => {
  applyPresetLocation();
});
priceFilter.addEventListener("change", (event) => {
  state.price = event.target.value;
  renderList();
});
categoryFilter.addEventListener("change", (event) => {
  state.category = event.target.value;
  renderList();
});
sortFilter.addEventListener("change", (event) => {
  state.sort = event.target.value;
  renderList();
});

updateStatus("위치 권한 또는 주소 입력으로 실제 업체를 조회해 주세요. (OSM 기반)");
renderList();
