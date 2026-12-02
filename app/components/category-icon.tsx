import {
  AnchorIcon,
  BicycleIcon,
  BuildingIcon,
  BusIcon,
  CarIcon,
  EducationIcon,
  FinanceIcon,
  FireIcon,
  GridIcon,
  HomeIcon,
  HospitalIcon,
  IndustryIcon,
  LightningIcon,
  MapBoundaryIcon,
  PipelinesIcon,
  PlaneIcon,
  RainDropIcon,
  RainIcon,
  StoreIcon,
  TheaterIcon,
  TrainIcon,
  TrainProfileIcon,
  TrainSpeedIcon,
  TramIcon,
  TreeIcon,
  WindPowerIcon,
} from "./icons";
import { type Icon, type IconProps } from "./icon";
import { mainCategoryOf, type Category } from "../lib/data";

/**
 * Each category's icon. Optional: a category without one takes its main
 * category's, so a new one needs no icon to show.
 */
const icons: Partial<Record<Category, Icon>> = {
  Samferdsel: TrainSpeedIcon,
  Vei: CarIcon,
  Jernbane: TrainIcon,
  "T-bane": TrainProfileIcon,
  Sporvei: TramIcon,
  Kollektiv: BusIcon,
  "Sykkel og gange": BicycleIcon,
  Havn: AnchorIcon,
  Luftfart: PlaneIcon,
  Annet: GridIcon,
  Kraftproduksjon: WindPowerIcon,
  Strømnett: LightningIcon,
  Fjernvarme: FireIcon,
  "CO₂-lagring": IndustryIcon,
  Drikkevann: RainDropIcon,
  Avløp: PipelinesIcon,
  Overvann: RainIcon,
  Helse: HospitalIcon,
  Skole: EducationIcon,
  "Kultur og idrett": TheaterIcon,
  Forvaltning: FinanceIcon,
  Byutvikling: BuildingIcon,
  Byutviklingsområde: MapBoundaryIcon,
  Bolig: HomeIcon,
  Næring: StoreIcon,
  "Byrom og park": TreeIcon,
};

export default function CategoryIcon({
  category,
  ...props
}: IconProps & { category: Category }) {
  const Icon = icons[category] ?? icons[mainCategoryOf(category)] ?? BuildingIcon;
  return <Icon aria-hidden="true" {...props} />;
}

