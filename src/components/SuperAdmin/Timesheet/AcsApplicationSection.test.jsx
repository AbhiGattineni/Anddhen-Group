import React, { useState } from 'react';
import PropTypes from 'prop-types';
import { render, screen, fireEvent } from '@testing-library/react';
import AcsApplicationSection, {
  createBlankAcsEntry,
  validateAcsEntries,
} from './AcsApplicationSection';

jest.mock('src/services/connector/firebase', () => ({ db: {} }));

function Harness({ suggestions = [], rateConfig = null, employeeUid = 'u1' }) {
  const [entries, setEntries] = useState([createBlankAcsEntry('2026-12-22')]);
  return (
    <AcsApplicationSection
      entries={entries}
      onChange={setEntries}
      suggestions={suggestions}
      rateConfig={rateConfig}
      employeeUid={employeeUid}
      defaultDate="2026-12-22"
    />
  );
}

Harness.propTypes = {
  suggestions: PropTypes.arrayOf(PropTypes.object),
  rateConfig: PropTypes.object,
  employeeUid: PropTypes.string,
};

describe('AcsApplicationSection', () => {
  it('auto-fills WhatsApp group from student suggestions, computes live ₹ payout, and supports multiple students', () => {
    render(
      <Harness
        suggestions={[{ studentName: 'Rahul Sharma', whatsappGroup: 'Rahul - US Java' }]}
        rateConfig={{
          defaults: { ACS: { directRate: 8, easyApplyRate: 4, currency: 'INR' } },
          overrides: { ACS: { u1: { directRate: 10, easyApplyRate: 5 } } },
        }}
        employeeUid="u1"
      />
    );

    const studentInput = screen.getByLabelText('Student 1 name');
    fireEvent.focus(studentInput);
    fireEvent.mouseDown(screen.getByText('Rahul Sharma'));

    expect(screen.getByLabelText('Student 1 WhatsApp group').value).toBe('Rahul - US Java');

    fireEvent.change(screen.getByLabelText('Student 1 direct applications'), {
      target: { value: '10' },
    });
    fireEvent.change(screen.getByLabelText('Student 1 easy apply jobs'), {
      target: { value: '4' },
    });

    // Custom rate u1: 10*10 + 4*5 = ₹120
    expect(screen.getByText('Est. ₹120')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Add student/i }));
    expect(screen.getByText('Student #2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove student 2' }));
    expect(screen.queryByText('Student #2')).not.toBeInTheDocument();
  });

  it('validates student name, WhatsApp group, and non-zero application counts', () => {
    const blank = createBlankAcsEntry('2026-12-22');
    expect(validateAcsEntries([blank])).toMatch(/student name/i);
    expect(validateAcsEntries([{ ...blank, studentName: 'Rahul' }])).toMatch(/WhatsApp group/i);
    expect(
      validateAcsEntries([{ ...blank, studentName: 'Rahul', whatsappGroup: 'Rahul-WA' }])
    ).toMatch(/at least 1/i);
    expect(
      validateAcsEntries([
        {
          ...blank,
          studentName: 'Rahul',
          whatsappGroup: 'Rahul-WA',
          directApplications: '5',
          easyApply: '0',
        },
      ])
    ).toBe('');
  });
});
