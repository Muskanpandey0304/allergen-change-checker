/**
 * Project page: an overview of every dish, its recorded allergens and
 * the label updates still to do.
 * UI Kit: only components from @forge/react can be used here.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  DynamicTable,
  Heading,
  Inline,
  List,
  ListItem,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Tag,
  TagGroup,
  Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';

/** "1 dish", "2 dishes" */
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const head = {
  cells: [
    { key: 'dish', content: 'Dish', isSortable: true },
    { key: 'item', content: 'Work item' },
    { key: 'allergens', content: 'Recorded allergens' },
    { key: 'status', content: 'Records' },
  ],
};

function dishRows(dishes) {
  return dishes.map((row) => ({
    key: row.workItem,
    cells: [
      { key: 'dish', content: row.dish },
      { key: 'item', content: row.workItem },
      {
        key: 'allergens',
        content: row.allergens.length ? (
          <TagGroup>
            {row.allergens.map((allergen) => (
              <Tag key={allergen} text={allergen} />
            ))}
          </TagGroup>
        ) : (
          'None recorded'
        ),
      },
      {
        key: 'status',
        content: row.complete ? (
          <Lozenge appearance="success">Complete</Lozenge>
        ) : (
          <Lozenge appearance="removed" isBold>
            Unknown
          </Lozenge>
        ),
      },
    ],
  }));
}

function Overview({ data }) {
  return (
    <Stack space="space.300">
      <Inline space="space.200" shouldWrap>
        <Lozenge appearance="new">{count(data.dishes.length, 'dish', 'dishes')}</Lozenge>
        <Lozenge appearance="default">{count(data.itemCount, 'menu item', 'menu items')}</Lozenge>
        <Lozenge appearance={data.unknownCount ? 'removed' : 'success'}>
          {data.unknownCount} with incomplete records
        </Lozenge>
        <Lozenge appearance={data.pending.length ? 'inprogress' : 'success'}>
          {count(data.pending.length, 'label update', 'label updates')} pending
        </Lozenge>
      </Inline>

      {data.problems.length > 0 && (
        <SectionMessage appearance="warning" title="Records to fix">
          <List type="unordered">
            {data.problems.map((problem) => (
              <ListItem key={problem}>{problem}</ListItem>
            ))}
          </List>
        </SectionMessage>
      )}

      <Stack space="space.100">
        <Heading size="small">Dishes</Heading>
        <DynamicTable
          head={head}
          rows={dishRows(data.dishes)}
          rowsPerPage={20}
          emptyView="No dishes recorded. Ask the Allergen Change Checker agent to load the sample menu."
        />
      </Stack>

      <Stack space="space.100">
        <Heading size="small">Label updates pending</Heading>
        {data.pending.length ? (
          <List type="unordered">
            {data.pending.map((task) => (
              <ListItem key={task.workItem}>
                {task.workItem}: {task.summary} ({task.status})
              </ListItem>
            ))}
          </List>
        ) : (
          <Text>No label updates are pending.</Text>
        )}
      </Stack>

      <Text>
        Based on recorded data only. Dishes without an allergen listed are not confirmed free from
        it. A person must confirm every label.
      </Text>
    </Stack>
  );
}

function App() {
  const [data, setData] = useState(null);

  useEffect(() => {
    invoke('getOverview')
      .then(setData)
      .catch((error) => setData({ error: error.message }));
  }, []);

  if (!data) return <Spinner label="Loading the menu" />;
  if (data.error) {
    return (
      <SectionMessage appearance="error" title="The overview could not load">
        <Text>{data.error}</Text>
      </SectionMessage>
    );
  }
  return <Overview data={data} />;
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
