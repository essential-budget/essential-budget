import type { FC } from "react";
import { useTranslation } from "react-i18next";
import {
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonList,
  IonItem,
  IonLabel,
  IonBadge,
} from "@ionic/react";
import { chevronForwardOutline, settingsOutline } from "ionicons/icons";
import { Icon } from "../components/Icon.js";
import { IconButton } from "../components/IconButton.js";
import { DelayedSpinner } from "../components/DelayedSpinner.js";
import { EmptyListMessage } from "../components/EmptyListMessage.js";
import "./HomeCard.scss";

interface HomeCardItem {
  id: string;
  label: string;

  icon?: string;

  sublabel?: string;
}

interface HomeCardProps {
  title: string;
  icon: string;
  count: number;
  items: HomeCardItem[] | null;
  emptyTitle: string;
  emptyMessage: string;
  onItemClick: (item: HomeCardItem) => void;
  onHeaderClick: () => void;
  ariaLabel: string;

  onSettingsClick?: () => void;

  emptyActionLabel?: string;

  onEmptyAction?: () => void;

  errorTitle?: string;
  errorMessage?: string;

  onRetry?: () => void;
}

const HomeCard: FC<HomeCardProps> = ({
  title,
  icon,
  count,
  items,
  emptyTitle,
  emptyMessage,
  onItemClick,
  onHeaderClick,
  ariaLabel,
  onSettingsClick,
  emptyActionLabel,
  onEmptyAction,
  errorTitle,
  errorMessage,
  onRetry,
}) => {
  const { t } = useTranslation();
  const isLoading = items === null;
  const isEmpty = items !== null && items.length === 0;
  const hasError = Boolean(errorMessage);

  return (
    <IonCard className="home-card">
      <IonCardHeader class="card-header">
        <IonCardTitle>
          <Icon ionIcon={icon} className="card-header-icon" />
          <div className="card-title-group">
            <span className="card-title-text">{title}</span>
            <IonBadge color="medium" className="card-title-badge">
              {count}
            </IonBadge>
          </div>
          {onSettingsClick && (
            <IconButton
              ionIcon={settingsOutline}
              className="card-header-settings"
              onClick={onSettingsClick}
              ariaLabel={t("preferences")}
            />
          )}
          <IconButton
            ionIcon={chevronForwardOutline}
            className="card-header-arrow"
            onClick={onHeaderClick}
            ariaLabel={ariaLabel}
          />
        </IonCardTitle>
      </IonCardHeader>
      <IonCardContent>
        <div className="card-content-wrapper">
          {hasError ? (
            <EmptyListMessage
              title={errorTitle ?? t("couldNotLoad")}
              description={errorMessage}
              action={
                onRetry ? { label: t("retry"), onClick: onRetry } : undefined
              }
              testId="home-card-error"
            />
          ) : isLoading ? (
            <DelayedSpinner inline delay={200} />
          ) : isEmpty ? (
            <EmptyListMessage
              title={emptyTitle}
              description={emptyMessage}
              action={
                emptyActionLabel && onEmptyAction
                  ? { label: emptyActionLabel, onClick: onEmptyAction }
                  : undefined
              }
              testId="home-card-empty"
            />
          ) : (
            <IonList lines="full">
              {items?.map((item) => (
                <IonItem key={item.id} button onClick={() => onItemClick(item)}>
                  {item.icon && (
                    <Icon
                      ionIcon={item.icon}
                      slot="start"
                      size="1.25rem"
                      className="home-card-item-icon"
                    />
                  )}
                  <IonLabel>
                    {item.label}
                    {item.sublabel && <p>{item.sublabel}</p>}
                  </IonLabel>
                </IonItem>
              ))}
            </IonList>
          )}
        </div>
      </IonCardContent>
    </IonCard>
  );
};

export default HomeCard;
