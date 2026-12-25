/**
 * JSON-LD checks: does it parse, and does each node have the properties that
 * search engines require for its rich result?
 *
 * Every typed node is visited: root objects, arrays, @graph members and nested
 * values such as Product.review. A stub that only points at another node
 * ({"@type": "Organization", "@id": "#org"}) is a reference and is skipped.
 */

const MAX_NODES = 1000;

// LocalBusiness and its common schema.org subtypes.
const LOCAL_BUSINESS = new Set(
  `localbusiness animalshelter automotivebusiness autobodyshop autodealer autopartsstore autorental autorepair
  autowash gasstation motorcycledealer motorcyclerepair childcare dentist drycleaningorlaundry emergencyservice
  firestation hospital policestation employmentagency entertainmentbusiness amusementpark artgallery casino comedyclub
  movietheater nightclub financialservice accountingservice bankorcreditunion insuranceagency foodestablishment bakery
  barorpub brewery cafeorcoffeeshop distillery fastfoodrestaurant icecreamshop restaurant winery governmentoffice
  postoffice healthandbeautybusiness beautysalon dayspa hairsalon healthclub nailsalon tattooparlor
  homeandconstructionbusiness electrician generalcontractor hvacbusiness housepainter locksmith movingcompany plumber
  roofingcontractor legalservice attorney notary library lodgingbusiness bedandbreakfast campground hostel hotel motel
  resort medicalbusiness medicalclinic optician pharmacy physician professionalservice realestateagent recyclingcenter
  selfstorage shoppingcenter sportsactivitylocation bowlingalley exercisegym golfcourse skiresort sportsclub store
  bikestore bookstore clothingstore computerstore conveniencestore departmentstore electronicsstore florist
  furniturestore gardenstore grocerystore hardwarestore hobbyshop homegoodsstore jewelrystore liquorstore
  mobilephonestore musicstore outletstore pawnshop petstore shoestore sportinggoodsstore tireshop toystore
  wholesalestore travelagency touristinformationcenter`.split(/\s+/),
);
const ARTICLE = new Set(['article', 'newsarticle', 'blogposting']);

const asList = (value) => (Array.isArray(value) ? value : value == null ? [] : [value]);
const shortType = (type) => String(type).split(/[/#:]/).filter(Boolean).pop() ?? '';
const typesOf = (node) => asList(node['@type']).map(shortType).filter(Boolean);

function present(value) {
  if (value == null) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.some(present);
  return true;
}

const isReference = (node) => '@id' in node && Object.keys(node).every((key) => key === '@id' || key === '@type');

function typedNodes(root) {
  const found = [];
  const seen = new Set();
  const visit = (node, nested) => {
    if (!node || typeof node !== 'object' || seen.has(node) || found.length >= MAX_NODES) return;
    seen.add(node);
    if (Array.isArray(node)) {
      node.forEach((item) => visit(item, nested));
      return;
    }
    const typed = typesOf(node).length > 0;
    if (typed && !isReference(node)) found.push({ node, nested });
    asList(node['@graph']).forEach((item) => visit(item, false));
    for (const [key, value] of Object.entries(node)) {
      if (key !== '@graph' && key !== '@context') visit(value, typed || nested);
    }
  };
  visit(root, false);
  return found;
}

function inspect(type, node, nested) {
  const required = [];
  const recommended = [];
  const need = (...props) => props.forEach((prop) => present(node[prop]) || required.push(prop));

  if (type === 'faqpage') {
    need('mainEntity');
    const questions = asList(node.mainEntity).filter((q) => q && typeof q === 'object' && !isReference(q));
    if (questions.some((q) => !present(q.name))) required.push('mainEntity.name');
    if (questions.some((q) => !asList(q.acceptedAnswer).some((a) => present(a?.text) || (a?.['@id'] && !a.text)))) {
      required.push('mainEntity.acceptedAnswer.text');
    }
  } else if (type === 'product') {
    need('name');
    if (!present(node.offers) && !present(node.review) && !present(node.aggregateRating)) {
      required.push('offers, review or aggregateRating');
    }
  } else if (type === 'review') {
    need('author', 'reviewRating');
    const rating = asList(node.reviewRating)[0];
    if (rating && typeof rating === 'object' && !isReference(rating) && !present(rating.ratingValue)) {
      required.push('reviewRating.ratingValue');
    }
    if (!nested) need('itemReviewed');
  } else if (type === 'aggregaterating') {
    need('ratingValue');
    if (!present(node.ratingCount) && !present(node.reviewCount)) required.push('ratingCount or reviewCount');
    if (!nested) need('itemReviewed');
  } else if (type === 'breadcrumblist') {
    need('itemListElement');
  } else if (LOCAL_BUSINESS.has(type)) {
    need('name', 'address');
  } else if (ARTICLE.has(type)) {
    // Google lists no required Article properties, only recommended ones.
    for (const prop of ['headline', 'image', 'datePublished', 'author']) {
      if (!present(node[prop])) recommended.push(prop);
    }
  }
  return { required, recommended };
}

/**
 * @param {string} text the content of one <script type="application/ld+json">
 * @returns {{ error: string|null, issues: Array<{ type: string, required: string[], recommended: string[] }> }}
 */
export function validateJsonLd(text) {
  // Raw control characters are invalid JSON, but parsers in the wild accept them.
  // eslint-disable-next-line no-control-regex
  const source = String(text ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ').trim();
  if (!source) return { error: null, issues: [] };
  let data;
  try {
    data = JSON.parse(source);
  } catch (error) {
    return { error: error.message.replace(/\s+/g, ' '), issues: [] };
  }

  const issues = new Map();
  for (const { node, nested } of typedNodes(data)) {
    for (const type of typesOf(node)) {
      const result = inspect(type.toLowerCase(), node, nested);
      if (result.required.length === 0 && result.recommended.length === 0) continue;
      issues.set(JSON.stringify([type, result]), { type, ...result });
    }
  }
  return { error: null, issues: [...issues.values()] };
}
